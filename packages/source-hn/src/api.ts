import type { GuardedFetch } from "@tracker/engine";
import { AppError, htmlToText, isAppError, publicLink } from "@tracker/kernel";
import { z } from "zod";

const API = "https://hacker-news.firebaseio.com/v0";
const MAX_JSON_BYTES = 256 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_TOP_LEVEL_COMMENTS = 30;
const MAX_COMMENT_DEPTH = 2;
const MAX_COMMENT_CHARS = 800;

export function itemUrl(id: number): string {
  return `${API}/item/${id}.json`;
}

export const TOP_STORIES_URL = `${API}/topstories.json`;

/** The story's page on Hacker News: its discussion, and the link of a text post. */
export function discussionUrl(id: number): string {
  return `https://news.ycombinator.com/item?id=${id}`;
}

const itemId = z.int().positive();
// The last second a JavaScript date can hold. A later posting time is a bad answer, and its
// milliseconds, plus a row's retention, would leave the integers the state can store.
export const postedAt = z.int().nonnegative().max(8_640_000_000_000);
const envelopeSchema = z.object({
  id: itemId,
  type: z.string().optional(),
  deleted: z.boolean().default(false),
  dead: z.boolean().default(false),
  kids: z.array(itemId).default([]),
});
const storySchema = z.object({
  title: z.string().trim().min(1),
  url: z.string().optional(),
  text: z.string().optional(),
  score: z.int().nonnegative().default(0),
  descendants: z.int().nonnegative().default(0),
  time: postedAt,
});
const commentSchema = z.object({
  parent: itemId,
  text: z.string().default(""),
});

function statusError(status: number, url: string): AppError {
  const details = { status, url };
  if (status === 429) return new AppError("rate_limited", `Hacker News answered 429`, { details });
  if (status >= 500) {
    return new AppError("upstream_unavailable", `Hacker News answered ${status}`, { details });
  }
  return new AppError("upstream_rejected", `Hacker News answered ${status}`, { details });
}

function upstream<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new AppError("invalid_response", `Hacker News sent an invalid ${what}`, {
    details: { issues: result.error.issues.map((issue) => issue.path.map(String).join(".")) },
  });
}

async function getJson(fetch: GuardedFetch, url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    timeoutMs: TIMEOUT_MS,
    maxBytes: MAX_JSON_BYTES,
  });
  if (!response.ok) throw statusError(response.status, url);
  const body = await response.text();
  try {
    return JSON.parse(body) as unknown;
  } catch (cause) {
    throw new AppError("invalid_response", "Hacker News sent a body that is not JSON", {
      cause,
      details: { url },
    });
  }
}

/** The front page's ranked story ids, best first. */
export async function topStories(fetch: GuardedFetch): Promise<number[]> {
  return upstream(z.array(itemId), await getJson(fetch, TOP_STORIES_URL), "story list");
}

export interface Story {
  readonly id: number;
  readonly title: string;
  // The linked page, or null for a text post.
  readonly url: string | null;
  // A text post's body, as plain text.
  readonly text: string | null;
  readonly points: number;
  readonly comments: number;
  readonly publishedAt: number;
  readonly kids: readonly number[];
}

type Envelope = z.infer<typeof envelopeSchema>;

async function readItem(
  fetch: GuardedFetch,
  id: number,
): Promise<{ raw: unknown; item: Envelope } | null> {
  const raw = await getJson(fetch, itemUrl(id));
  if (raw === null) return null;
  const item = upstream(envelopeSchema, raw, "item");
  if (item.id !== id || (item.type === undefined && !item.deleted && !item.dead)) {
    throw new AppError("invalid_response", "A Hacker News item does not match its request", {
      details: { id },
    });
  }
  return { raw, item };
}

/** One live story, or null when it is missing, dead, deleted, or not a story (a job, a poll). */
export async function story(fetch: GuardedFetch, id: number): Promise<Story | null> {
  const read = await readItem(fetch, id);
  if (read === null) return null;
  const { raw, item } = read;
  if (item.deleted || item.dead || item.type !== "story") return null;
  const fields = upstream(storySchema, raw, "story");
  const text = fields.text === undefined ? "" : htmlToText(fields.text);
  return {
    id,
    title: fields.title,
    url: fields.url === undefined || fields.url === "" ? null : publicLink(fields.url),
    text: text === "" ? null : text,
    points: fields.score,
    comments: fields.descendants,
    publishedAt: fields.time * 1000,
    kids: item.kids,
  };
}

export interface Comment {
  readonly id: number;
  readonly parentId: number;
  // 0 for a reply to the story.
  readonly depth: number;
  readonly text: string;
}

interface Node {
  readonly id: number;
  readonly parentId: number;
  readonly depth: number;
  readonly children: Node[];
  comment?: Comment;
}

/**
 * The visible comments of a story in display order, bounded: at most `requests` item requests,
 * 30 replies to the story, two levels of replies below them, and 800 characters a comment. Items
 * are fetched `concurrency` at a time but processed in queue order, so the result is what a
 * sequential walk would give. A comment that cannot be read for good is skipped; a retryable
 * failure fails the walk, so the reading is retried.
 */
export async function commentTree(
  fetch: GuardedFetch,
  root: Story,
  limits: { readonly requests: number; readonly concurrency: number },
): Promise<Comment[]> {
  const seen = new Set([root.id]);
  const queue: Node[] = [];
  const enqueue = (ids: readonly number[], parentId: number, depth: number, limit: number) => {
    const nodes: Node[] = [];
    for (const id of ids) {
      if (nodes.length === limit || queue.length === limits.requests) break;
      if (seen.has(id)) continue;
      seen.add(id);
      const node: Node = { id, parentId, depth, children: [] };
      nodes.push(node);
      queue.push(node);
    }
    return nodes;
  };
  const roots = enqueue(root.kids, root.id, 0, MAX_TOP_LEVEL_COMMENTS);
  for (let cursor = 0; cursor < queue.length;) {
    const wave = queue.slice(cursor, cursor + Math.max(1, limits.concurrency));
    cursor += wave.length;
    const fetched = await Promise.all(
      wave.map((node) =>
        readItem(fetch, node.id).catch((error: unknown) => {
          if (isAppError(error) && error.kind === "permanent") return null;
          throw error;
        }),
      ),
    );
    for (const [offset, node] of wave.entries()) {
      const read = fetched[offset];
      if (read === undefined || read === null) continue;
      const { raw, item } = read;
      if (item.type !== undefined && item.type !== "comment") continue;
      if (!item.dead && !item.deleted) {
        const fields = upstream(commentSchema, raw, "comment");
        const text = htmlToText(fields.text).slice(0, MAX_COMMENT_CHARS).trim();
        if (fields.parent === node.parentId && text !== "") {
          node.comment = { id: node.id, parentId: node.parentId, depth: node.depth, text };
        }
      }
      if (node.depth < MAX_COMMENT_DEPTH) {
        node.children.push(...enqueue(item.kids, node.id, node.depth + 1, limits.requests));
      }
    }
  }
  const comments: Comment[] = [];
  const append = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if (node.comment !== undefined) comments.push(node.comment);
      append(node.children);
    }
  };
  append(roots);
  return comments;
}
