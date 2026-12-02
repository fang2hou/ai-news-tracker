import type { LocaleId } from "@tracker/engine";
import type { Clock, Json } from "@tracker/kernel";
import { z } from "zod";

// Offline stand-ins for Hacker News and for the model on this source's prompts, for end-to-end
// tests and local runs that have no network. The model's answers are in the deployment's locale
// and say they are offline readings.

const MINUTE = 60_000;
const HN_API = "https://hacker-news.firebaseio.com/v0/";
const HN_SEARCH = "https://hn.algolia.com/api/v1/";

interface Words {
  readonly mark: string;
  readonly summary: (title: string) => string;
  readonly discussion: string;
}

const WORDS: Readonly<Record<LocaleId, Words>> = {
  "zh-CN": {
    mark: "离线示例：",
    summary: (title) => `离线示例：${title} 的要点摘自原文。`,
    discussion: "离线示例：讨论摘自帖子下的评论。",
  },
  ja: {
    mark: "オフライン例：",
    summary: (title) => `オフライン例：${title} の要点を原文から抜き出しました。`,
    discussion: "オフライン例：議論は投稿へのコメントから抜き出しました。",
  },
  en: {
    mark: "Offline sample: ",
    summary: (title) => `Offline sample: the main points of ${title}, taken from the original.`,
    discussion: "Offline sample: the discussion is taken from the comments under the post.",
  },
};

const screenPrompt = z.object({ stories: z.array(z.object({ id: z.string() })) });
const storyPrompt = z.object({
  title: z.string(),
  piece: z.object({ text: z.string() }).nullable(),
  comments: z.array(z.object({ text: z.string() })),
});

/**
 * The offline answer to the title screen, a `fast` prompt: every story is core. Null when the
 * request is not the screen. `ids` are the stories it was asked about.
 */
export function offlineScreen(
  role: "deep" | "fast",
  prompt: unknown,
): { readonly ids: readonly string[]; readonly answer: unknown } | null {
  const screen = screenPrompt.safeParse(prompt);
  if (role !== "fast" || !screen.success) return null;
  const ids = screen.data.stories.map((story) => story.id);
  return {
    ids,
    answer: {
      stories: ids.map((id) => ({ id, relevance: "core", primary_product_release: false })),
    },
  };
}

/**
 * The offline answer to a story prompt: the page and the first comment restated, scored as a
 * first-hand piece in focus. Null when `prompt` is not a story's. `title` is the story's.
 */
export function offlineStory(
  prompt: unknown,
  locale: LocaleId,
): { readonly title: string; readonly answer: unknown } | null {
  const story = storyPrompt.safeParse(prompt);
  if (!story.success) return null;
  const words = WORDS[locale];
  const { title, piece, comments } = story.data;
  const [first] = comments;
  return {
    title,
    answer: {
      headline: `${words.mark}${title.slice(0, 120)}`,
      summary: words.summary(title.slice(0, 120)),
      points: [{ text: (piece?.text ?? title).slice(0, 170), implication: null }],
      discussion:
        first === undefined
          ? null
          : {
              summary: words.discussion,
              stances: [{ side: "context", text: first.text.slice(0, 190), quote: null }],
            },
      rubric: { fit: 3, impact: 2, substance: 2, evidence: 3 },
    },
  };
}

/** The page a scripted story links to, served by the offline Hacker News. */
export function storyPageUrl(id: number): string {
  return `https://example.com/hn/${id}`;
}

export interface OfflineStory {
  readonly title: string;
  readonly points: number;
  readonly comments: number;
  readonly publishedAt: number;
}

/**
 * Hacker News, offline: a ranked front page the test can change, the official API and the
 * search API over the same stories, each search hit updated at the time of the request, a page
 * for each story and two comments under it.
 */
export interface OfflineHackerNews {
  board: number[];
  readonly stories: Map<number, OfflineStory>;
  // Every request it answered, in order.
  readonly calls: string[];
  // The answer for `url`, or undefined when the URL is not Hacker News's.
  answer(url: string): Response | undefined;
}

// A quiet front page: steady stories that never qualify, so the trend page has a board.
const QUIET_TITLES = [
  "A visual guide to how terminals render text",
  "Show HN: A tiny static site generator in one file",
  "The history of the floppy disk write-protect notch",
  "Why our database migrations run in two phases",
  "Notes on writing a garbage collector for fun",
  "Ask HN: What is your note-taking setup in 2026?",
  "Typesetting mathematics on the web, revisited",
  "A field report on running a mail server at home",
  "Understanding the cost of a context switch",
  "The design of a calm on-call rotation",
  "Reading old manuals: lessons from 1980s software",
  "How small teams review code without blocking",
];

const commentText = (story: number, index: number): string =>
  index === 0
    ? `Story ${story}: this matches what we saw after switching, and the tests caught two regressions.`
    : `Story ${story}: the benchmark leaves out cold starts, which is where most of our time goes.`;

/** The offline Hacker News on `clock`, its quiet stories published three hours before `start`. */
export function offlineHackerNews(clock: Clock, start: number): OfflineHackerNews {
  const stories = new Map<number, OfflineStory>();
  for (const [index, title] of QUIET_TITLES.entries()) {
    stories.set(7001 + index, {
      title,
      points: 20 + index * 3,
      comments: 3 + index * 2,
      publishedAt: start - 3 * 60 * MINUTE,
    });
  }
  const calls: string[] = [];
  const hit = (id: number): Json[] => {
    const story = stories.get(id);
    if (story === undefined) return [];
    return [
      {
        objectID: String(id),
        title: story.title,
        url: storyPageUrl(id),
        points: story.points,
        num_comments: story.comments,
        created_at_i: Math.floor(story.publishedAt / 1000),
        updated_at: new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/u, "Z"),
      },
    ];
  };
  const item = (id: number): Json => {
    const story = stories.get(id);
    if (story !== undefined) {
      return {
        by: "someone",
        descendants: story.comments,
        id,
        kids: [id * 100 + 1, id * 100 + 2],
        score: story.points,
        time: Math.floor(story.publishedAt / 1000),
        title: story.title,
        type: "story",
        url: storyPageUrl(id),
      };
    }
    const parent = Math.floor(id / 100);
    const index = (id % 100) - 1;
    if (!stories.has(parent) || index < 0 || index > 1) return null;
    return {
      by: "someone",
      id,
      parent,
      text: commentText(parent, index),
      time: Math.floor(clock.now() / 1000),
      type: "comment",
    };
  };
  const news: OfflineHackerNews = {
    board: [...stories.keys()],
    stories,
    calls,
    answer(url) {
      const id = Number(/\/hn\/(\d+)$/u.exec(url)?.[1]);
      if (url === storyPageUrl(id)) {
        calls.push(url);
        const story = stories.get(id);
        return new Response(
          `<html><body><article><h1>${story?.title ?? ""}</h1><p>The project explains what changed in this release, how it was measured, and what it means for teams that use it every day.</p></article></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      if (!url.startsWith(HN_API) && !url.startsWith(HN_SEARCH)) return undefined;
      calls.push(url);
      if (url === `${HN_API}topstories.json`) return Response.json(news.board);
      const itemId = /\/item\/(\d+)\.json$/u.exec(url)?.[1];
      if (itemId !== undefined) return Response.json(item(Number(itemId)));
      let ids: number[] = [];
      if (url.startsWith(`${HN_SEARCH}search?tags=front_page&`)) ids = news.board.slice(0, 30);
      else if (url.startsWith(`${HN_SEARCH}search?tags=story,(`)) {
        ids = [...url.matchAll(/story_(\d+)/gu)].map((match) => Number(match[1]));
      } else if (url.startsWith(`${HN_SEARCH}search_by_date?`)) {
        const filters = decodeURIComponent(/numericFilters=([^&]+)/u.exec(url)?.[1] ?? "");
        const floor = (name: string) =>
          Number(new RegExp(`${name}>=(\\d+)`, "u").exec(filters)?.[1] ?? Infinity);
        ids = [...stories.entries()]
          .filter(
            ([, story]) =>
              story.points >= floor("points") &&
              story.comments >= floor("num_comments") &&
              story.publishedAt / 1000 >= floor("created_at_i"),
          )
          .map(([found]) => found);
      } else {
        return new Response("not found", { status: 404 });
      }
      return Response.json({ hits: ids.flatMap(hit), hitsPerPage: 100, page: 0 });
    },
  };
  return news;
}
