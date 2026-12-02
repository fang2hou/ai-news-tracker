import { readFileSync } from "node:fs";

import { createEngine } from "@tracker/engine";
import type { Deployment, Engine, GuardedFetch, Identity, Llm } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import type { ManualClock } from "@tracker/engine/memory";
import { fakeFetch } from "@tracker/engine/testing";
import type { CannedResponse, FakeFetch } from "@tracker/engine/testing";
import { AppError, parse } from "@tracker/kernel";
import type { Json, Logger } from "@tracker/kernel";
import { memoryPlatform } from "@tracker/platform-memory";
import type { MemoryPlatform } from "@tracker/platform-memory";
import { createSite } from "@tracker/site";
import { z } from "zod";

import { SECRETS, composition } from "./composition.ts";

// The personal composition with everything that would leave the machine replaced: the saved
// pages and GitHub answers and a scripted Hacker News instead of the network, a model that
// answers from what it is given, and made-up secrets. The end-to-end test and the local run both
// start here.

const MINUTE = 60_000;

// Just after the fixtures were saved, at noon in Tokyo: outside the route's quiet hours, and
// the newest saved releases are still fresh.
export const OFFLINE_EPOCH = Date.UTC(2026, 11, 1, 3, 0);

export const PAGE_URLS = {
  claudeCode: "https://code.claude.com/docs/en/changelog.md",
  chatgpt: "https://learn.chatgpt.com/docs/changelog",
  antigravity: "https://antigravity.google/docs/changelog.md",
} as const;

const REPOS = ["can1357/oh-my-pi", "stablyai/orca", "earendil-works/pi"] as const;

export function releasesUrl(repo: string): string {
  return `https://api.github.com/repos/${repo}/releases?per_page=20`;
}

export const WEBHOOKS = {
  news: "https://discord.com/api/webhooks/100/offline-news-token",
  maintainer: "https://discord.com/api/webhooks/200/offline-maintainer-token",
} as const;

// Where the Discord output posts: the webhook with `wait=true`.
export function postUrl(webhook: string): string {
  return `${webhook}?wait=true`;
}

export const OFFLINE_SECRETS: Readonly<Record<string, string>> = {
  [SECRETS.news]: WEBHOOKS.news,
  [SECRETS.maintainer]: WEBHOOKS.maintainer,
  [SECRETS.github]: "offline-github-token",
  [SECRETS.submissionsPassphrase]: "offline passphrase",
  [SECRETS.submissionsMcpToken]: "offline-mcp-token",
};

export function fixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
}

/** Every URL the composition fetches, answered from `fixtures/`. */
export function fixtureFetch(): FakeFetch {
  const responses: Record<string, CannedResponse> = {
    [PAGE_URLS.claudeCode]: { body: fixture("claude-code.md") },
    [PAGE_URLS.chatgpt]: { body: fixture("chatgpt.html.txt") },
    [PAGE_URLS.antigravity]: { body: fixture("antigravity.md") },
    [postUrl(WEBHOOKS.news)]: { json: { id: "1000" } },
    [postUrl(WEBHOOKS.maintainer)]: { json: { id: "2000" } },
  };
  for (const repo of REPOS) {
    const name = repo.slice(repo.indexOf("/") + 1);
    responses[releasesUrl(repo)] = {
      headers: { "content-type": "application/json" },
      body: fixture(`github/${name}-releases.json`),
    };
  }
  return fakeFetch(responses);
}

const HN_API = "https://hacker-news.firebaseio.com/v0/";
const HN_SEARCH = "https://hn.algolia.com/api/v1/";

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

export function offlineHackerNews(clock: ManualClock): OfflineHackerNews {
  const stories = new Map<number, OfflineStory>();
  for (const [index, title] of QUIET_TITLES.entries()) {
    stories.set(7001 + index, {
      title,
      points: 20 + index * 3,
      comments: 3 + index * 2,
      publishedAt: OFFLINE_EPOCH - 3 * 60 * MINUTE,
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

const releasePrompt = z.object({ title: z.string(), notes: z.string() });
const screenPrompt = z.object({ stories: z.array(z.object({ id: z.string() })) });
const submissionPrompt = z.object({
  url: z.string(),
  title: z.string().nullable(),
  text: z.string().nullable(),
  note: z.string().nullable(),
});
const storyPrompt = z.object({
  title: z.string(),
  piece: z.object({ text: z.string() }).nullable(),
  comments: z.array(z.object({ text: z.string() })),
});

const CATEGORIES = ["new", "change", "fix"] as const;

// The notes' own list items, without markup or links, as a model might restate them.
function noteLines(notes: string): string[] {
  return notes
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[-*+]\s+/u.test(line))
    .map((line) =>
      line
        .replace(/^[-*+]\s+/u, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
        .replace(/https?:\/\/\S+/gu, "")
        .replace(/[*_`\\<>#[\]]/gu, "")
        .replace(/\s+/gu, " ")
        .trim(),
    )
    .filter((line) => line.length >= 12)
    .map((line) => (line.length > 170 ? `${line.slice(0, 169)}…` : line));
}

export interface OfflineModel extends Llm {
  // The title of every release it was asked to read, in order.
  readonly titles: string[];
  // The title of every Hacker News story it was asked to read, in order.
  readonly stories: string[];
  // The id of every story the title screen asked about, in order.
  readonly screened: string[];
  // The address of every submission it was asked to read, in order.
  readonly submissions: string[];
}

function answer<T>(schema: z.ZodType<T>, value: unknown) {
  try {
    return { value: parse(schema, value, "offline answer"), model: "offline/notes", usage: null };
  } catch (error) {
    throw new AppError("invalid_response", "The offline model has no answer for this prompt", {
      cause: error,
    });
  }
}

/**
 * A model that needs no network. On the Hacker News title screen it calls every story core. On
 * a Hacker News story it restates the page and the first comment, and scores a first-hand piece
 * in focus. On a submission it restates the text or the note, and scores a piece about a
 * keyboard as off topic and anything else as a first-hand piece in focus. On a changelog release
 * it restates the first three list items of the notes as points. Every summary says it is an
 * offline reading.
 */
export function offlineModel(): OfflineModel {
  const titles: string[] = [];
  const stories: string[] = [];
  const screened: string[] = [];
  const submitted: string[] = [];
  return {
    titles,
    stories,
    screened,
    submissions: submitted,
    async object(request) {
      const prompt: unknown = JSON.parse(request.prompt);
      const screen = screenPrompt.safeParse(prompt);
      if (request.role === "fast" && screen.success) {
        screened.push(...screen.data.stories.map((story) => story.id));
        return answer(request.schema, {
          stories: screen.data.stories.map(({ id }) => ({
            id,
            relevance: "core",
            primary_product_release: false,
          })),
        });
      }
      const story = storyPrompt.safeParse(prompt);
      if (story.success) {
        stories.push(story.data.title);
        const [first] = story.data.comments;
        return answer(request.schema, {
          headline: `离线示例：${story.data.title.slice(0, 120)}`,
          summary: `离线示例：${story.data.title.slice(0, 120)} 的要点摘自原文。`,
          points: [
            {
              text: (story.data.piece?.text ?? story.data.title).slice(0, 170),
              implication: null,
            },
          ],
          discussion:
            first === undefined
              ? null
              : {
                  summary: "离线示例：讨论摘自帖子下的评论。",
                  stances: [{ side: "context", text: first.text.slice(0, 190), quote: null }],
                },
          rubric: { fit: 3, impact: 2, substance: 2, evidence: 3 },
        });
      }
      const submission = submissionPrompt.safeParse(prompt);
      if (submission.success) {
        const { url, title, text, note } = submission.data;
        submitted.push(url);
        const body = (text ?? note ?? url).slice(0, 170);
        const offTopic = /keyboard/iu.test(`${title ?? ""} ${body}`);
        return answer(request.schema, {
          headline: `离线示例：${(title ?? url).slice(0, 120)}`,
          summary: `离线示例：${body.slice(0, 120)}`,
          points: [{ text: body, implication: null }],
          rubric: offTopic
            ? {
                fit: { score: 1, why: "离线示例：不是 AI 开发的话题" },
                impact: { score: 0, why: "离线示例：不会改变工作方式" },
                substance: { score: 1, why: "离线示例：以个人感想为主" },
                evidence: { score: 2, why: "离线示例：基于亲身经历" },
              }
            : {
                fit: { score: 3, why: "离线示例：AI 开发的一手信息" },
                impact: { score: 2, why: "离线示例：可供团队参考" },
                substance: { score: 3, why: "离线示例：有实测数据" },
                evidence: { score: 3, why: "离线示例：步骤可以复现" },
              },
        });
      }
      const release = parse(releasePrompt, prompt, "offline model prompt");
      titles.push(release.title);
      const points = noteLines(release.notes)
        .slice(0, 3)
        .map((text, index) => ({
          category: CATEGORIES[index % CATEGORIES.length],
          text,
          implication: null,
        }));
      const reply = {
        summary: `离线示例：${release.title.slice(0, 120)} 的要点摘自原文。`,
        points,
        quotes: [],
        impact: points.length === 0 ? 0 : 2,
      };
      return answer(request.schema, reply);
    },
  };
}

export interface OfflineRun {
  readonly deployment: Deployment;
  readonly platform: MemoryPlatform;
  readonly engine: Engine;
  readonly fetch: FakeFetch;
  readonly hackerNews: OfflineHackerNews;
  readonly model: OfflineModel;
  readonly site: (request: Request) => Promise<Response>;
  // Handles due jobs, and the jobs they enqueue, until none is due.
  drain(): Promise<void>;
  // Lets `count` minutes pass, ticking and draining every minute as the cron and the queues
  // would.
  minutes(count: number): Promise<void>;
  // GETs a path on the reader site.
  page(path: string): Promise<{ readonly status: number; readonly html: string }>;
  // POSTs a form to a path on the reader site, as a browser on the site would.
  post(
    path: string,
    fields: Readonly<Record<string, string>>,
  ): Promise<{ readonly status: number; readonly location: string | null }>;
}

export interface OfflineOptions {
  readonly log?: Logger;
  // Keep only these sources, and the routes from them.
  readonly sources?: readonly string[];
  // Who sent a request: the memory platform identifies nobody unless given this.
  readonly identify?: (request: Request) => Promise<Identity | null>;
}

export function offlineRun(options: OfflineOptions = {}): OfflineRun {
  const clock = manualClock(OFFLINE_EPOCH);
  const saved = fixtureFetch();
  const hackerNews = offlineHackerNews(clock);
  const answered: GuardedFetch = async (url, init) => hackerNews.answer(url) ?? saved(url, init);
  const fetch: FakeFetch = Object.assign(answered, {
    calls: saved.calls,
    on: (url: string, response: Parameters<FakeFetch["on"]>[1]) => saved.on(url, response),
  });
  const model = offlineModel();
  const full = composition(() => model);
  const keep = options.sources;
  const deployment: Deployment =
    keep === undefined
      ? full
      : {
          ...full,
          sources: full.sources.filter((source) => keep.includes(source.id)),
          routes: full.routes.filter((route) => keep.includes(route.from)),
        };
  const platform = memoryPlatform({
    clock,
    fetch,
    secrets: OFFLINE_SECRETS,
    ...(options.identify === undefined ? {} : { identify: options.identify }),
  });
  const engine = createEngine(deployment, platform, options.log ? { log: options.log } : {});
  const site = createSite({
    store: platform.store,
    locale: deployment.locale,
    siteOrigin: deployment.siteOrigin,
    clock,
    timeZone: deployment.timeZone,
    ...(options.log ? { logger: options.log } : {}),
    sources: deployment.sources,
    routes: deployment.routes,
    state: (source) => platform.state(source),
    ...(platform.identify === undefined ? {} : { identify: platform.identify.bind(platform) }),
    actions: (source, identity) => engine.actionContext(source, identity),
  });

  const drain = async (): Promise<void> => {
    for (let round = 0; round < 1000; round += 1) {
      const jobs = platform.queue.takeDue(clock.now());
      if (jobs.length === 0) return;
      for (const job of jobs) await engine.handle(job);
    }
    throw new Error("The queue never drained");
  };

  return {
    deployment,
    platform,
    engine,
    fetch,
    hackerNews,
    model,
    site,
    drain,
    async minutes(count) {
      for (let minute = 0; minute < count; minute += 1) {
        await engine.tick();
        await drain();
        clock.advance(MINUTE);
      }
    },
    async page(path) {
      const response = await site(new Request(new URL(path, deployment.siteOrigin)));
      return { status: response.status, html: await response.text() };
    },
    async post(path, fields) {
      const response = await site(
        new Request(new URL(path, deployment.siteOrigin), {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: new URL(deployment.siteOrigin).origin,
          },
          body: new URLSearchParams(fields).toString(),
        }),
      );
      return { status: response.status, location: response.headers.get("location") };
    },
  };
}
