import type { GuardedFetch } from "@tracker/engine";
import { AppError, urlsInText } from "@tracker/kernel";
import { z } from "zod";

// An X post reads as an empty shell without a browser, so a submitted post is read through
// FxTwitter's public API instead, as the predecessor did (its `x.ts`): the post, the post it
// quotes or reposts, the author's thread around it, and the most liked replies. The pages the
// posts link to are not read.

const API = "https://api.fxtwitter.com/2";
// A conversation with long-form articles in it is one JSON document.
const MAX_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_THREAD_POSTS = 15;
const MAX_REPLIES = 3;
const MAX_POST_CHARS = 2000;
const MAX_THREAD_POST_CHARS = 250;
const MAX_REPLY_CHARS = 400;
const MAX_TITLE_CHARS = 300;

const postSchema = z.object({
  id: z.string(),
  text: z.string().default(""),
  likes: z.number().int().nonnegative().catch(0).default(0),
  author: z.object({ screen_name: z.string().min(1) }),
  article: z
    .object({
      title: z.string().optional(),
      preview_text: z.string().optional(),
      content: z.object({ blocks: z.array(z.object({ text: z.string() })).optional() }).optional(),
    })
    .nullable()
    .optional(),
  reposted_by: z.object({ screen_name: z.string() }).nullable().optional(),
});
type Post = z.infer<typeof postSchema>;
const tombstoneSchema = z.object({ type: z.literal("tombstone") });
const anyPostSchema = z.union([postSchema, tombstoneSchema]);
const conversationSchema = z.object({
  status: z
    .union([postSchema.extend({ quote: anyPostSchema.nullable().optional() }), tombstoneSchema])
    .nullable()
    .optional(),
  thread: z.array(anyPostSchema).nullable().optional(),
  replies: z.array(anyPostSchema).nullable().optional(),
});

const isPost = (post: unknown): post is Post => postSchema.safeParse(post).success;

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

// A post's text is its paragraphs; a long-form article's is its title and paragraphs.
function postText(post: Post): string {
  const article = post.article;
  if (article === undefined || article === null) return post.text.trim();
  const paragraphs = (article.content?.blocks ?? [])
    .map((block) => block.text.trim())
    .filter((paragraph) => paragraph !== "");
  const body =
    paragraphs.length > 0 ? paragraphs.join("\n\n") : (article.preview_text?.trim() ?? "");
  return article.title === undefined ? body : `${article.title.trim()}\n\n${body}`;
}

// The first line of a post, without the link X appends to a post that quotes or embeds one.
function headline(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? "";
  const last = urlsInText(line).at(-1);
  const bare =
    last !== undefined && line.slice(last.index + last.address.length).trim() === ""
      ? line.slice(0, last.index)
      : line;
  return clip(bare.replace(/\s+/gu, " "), MAX_TITLE_CHARS);
}

export interface XReading {
  readonly title: string;
  readonly text: string;
}

/**
 * The post as text: the quoted or reposted original first, then the author's thread around the
 * post (up to fifteen posts, seven before it at most), then up to three of the most liked replies
 * by others. Null when the post is gone. Any failure to reach or read the API rejects.
 */
export async function readXPost(fetch: GuardedFetch, id: string): Promise<XReading | null> {
  const response = await fetch(`${API}/conversation/${id}?ranking_mode=likes`, {
    headers: { accept: "application/json" },
    timeoutMs: TIMEOUT_MS,
    maxBytes: MAX_BYTES,
    redirect: "error",
  });
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError("upstream_unavailable", `FxTwitter answered ${response.status}`);
  }
  const parsed = conversationSchema.safeParse(await response.json());
  if (!parsed.success) throw new AppError("invalid_response", "FxTwitter sent an unknown shape");
  const { status, thread, replies } = parsed.data;
  if (status === null || status === undefined || !isPost(status)) return null;
  const quoted = isPost(status.quote) ? status.quote : null;
  const author = status.author.screen_name.toLowerCase();
  const chain = (thread ?? [])
    .filter(isPost)
    .filter((post) => post.author.screen_name.toLowerCase() === author);
  if (!chain.some((post) => post.id === status.id)) chain.unshift(status);
  const focal = chain.findIndex((post) => post.id === status.id);
  const after = Math.min(chain.length - focal - 1, MAX_THREAD_POSTS - 1);
  const before = Math.min(
    focal,
    Math.floor((MAX_THREAD_POSTS - 1) / 2),
    MAX_THREAD_POSTS - 1 - after,
  );
  const included = chain.slice(focal - before, focal + 1 + after);
  const threadIds = new Set(chain.map((post) => post.id));
  const top = (replies ?? [])
    .filter(isPost)
    .filter((post) => !threadIds.has(post.id) && post.author.screen_name.toLowerCase() !== author)
    .toSorted((left, right) => right.likes - left.likes)
    .slice(0, MAX_REPLIES);

  const actor = `@${status.author.screen_name}`;
  const reposter = status.reposted_by?.screen_name ?? null;
  const sections: string[] = [];
  if (quoted !== null) {
    sections.push(
      `Original post by @${quoted.author.screen_name}\n\n${clip(postText(quoted), MAX_POST_CHARS)}`,
      `Quoted by ${actor}\n\n${clip(status.text, MAX_POST_CHARS)}`,
    );
  }
  const threadPosts = included.filter((post) => quoted === null || post.id !== status.id);
  if (included.length > 1) {
    const range =
      included.length < chain.length
        ? `${chain.length} posts, ${included.length} included`
        : `${chain.length} posts`;
    sections.push(
      `Thread by ${actor} (${range})\n\n${threadPosts
        .map(
          (post, index) =>
            `${index + 1}/ ${clip(postText(post), post.id === status.id ? MAX_POST_CHARS : MAX_THREAD_POST_CHARS)}`,
        )
        .join("\n\n")}`,
    );
  } else if (quoted === null) {
    const head =
      reposter === null ? `Post by ${actor}` : `Reposted by @${reposter}; post by ${actor}`;
    sections.push(`${head}\n\n${clip(postText(status), MAX_POST_CHARS)}`);
  }
  if (top.length > 0) {
    sections.push(
      `Top replies\n\n${top
        .map(
          (reply) =>
            `- @${reply.author.screen_name} (${reply.likes} likes): ${clip(reply.text, MAX_REPLY_CHARS)}`,
        )
        .join("\n")}`,
    );
  }
  const main = quoted ?? status;
  const line = headline(postText(main)) || headline(status.text) || `@${main.author.screen_name}`;
  return { title: clip(`${actor}: ${line}`, MAX_TITLE_CHARS), text: sections.join("\n\n") };
}
