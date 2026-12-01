import { readFileSync } from "node:fs";

import { createEngine } from "@tracker/engine";
import type { Deployment, Engine, Llm } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import { fakeFetch } from "@tracker/engine/testing";
import type { CannedResponse, FakeFetch } from "@tracker/engine/testing";
import { AppError, parse } from "@tracker/kernel";
import type { Logger } from "@tracker/kernel";
import { memoryPlatform } from "@tracker/platform-memory";
import type { MemoryPlatform } from "@tracker/platform-memory";
import { createSite } from "@tracker/site";
import { z } from "zod";

import { SECRETS, composition } from "./composition.ts";

// The personal composition with everything that would leave the machine replaced: the saved
// pages and GitHub answers instead of the network, a model that answers from the notes, and
// made-up secrets. The end-to-end test and the local run both start here.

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

const releasePrompt = z.object({ title: z.string(), notes: z.string() });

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
}

/**
 * A model that needs no network: it reads the changelog prompt and restates the first three
 * list items of the notes as points, with a summary that says it is an offline reading.
 */
export function offlineModel(): OfflineModel {
  const titles: string[] = [];
  return {
    titles,
    async object(request) {
      const release = parse(releasePrompt, JSON.parse(request.prompt), "offline model prompt");
      titles.push(release.title);
      const points = noteLines(release.notes)
        .slice(0, 3)
        .map((text, index) => ({
          category: CATEGORIES[index % CATEGORIES.length],
          text,
          implication: null,
        }));
      const answer = {
        summary: `离线示例：${release.title.slice(0, 120)} 的要点摘自原文。`,
        points,
        quotes: [],
        impact: points.length === 0 ? 0 : 2,
      };
      try {
        return {
          value: parse(request.schema, answer, "offline answer"),
          model: "offline/notes",
          usage: null,
        };
      } catch (error) {
        throw new AppError("invalid_response", "The offline model only answers changelog reads", {
          cause: error,
        });
      }
    },
  };
}

export interface OfflineRun {
  readonly deployment: Deployment;
  readonly platform: MemoryPlatform;
  readonly engine: Engine;
  readonly fetch: FakeFetch;
  readonly model: OfflineModel;
  readonly site: (request: Request) => Promise<Response>;
  // Handles due jobs, and the jobs they enqueue, until none is due.
  drain(): Promise<void>;
  // Lets `count` minutes pass, ticking and draining every minute as the cron and the queues
  // would.
  minutes(count: number): Promise<void>;
  // GETs a path on the reader site.
  page(path: string): Promise<{ readonly status: number; readonly html: string }>;
}

export function offlineRun(options: { readonly log?: Logger } = {}): OfflineRun {
  const fetch = fixtureFetch();
  const model = offlineModel();
  const deployment = composition(() => model);
  const clock = manualClock(OFFLINE_EPOCH);
  const platform = memoryPlatform({ clock, fetch, secrets: OFFLINE_SECRETS });
  const engine = createEngine(deployment, platform, options.log ? { log: options.log } : {});
  const site = createSite({
    store: platform.store,
    locale: deployment.locale,
    siteOrigin: deployment.siteOrigin,
    clock,
    timeZone: deployment.timeZone,
    ...(options.log ? { logger: options.log } : {}),
    sources: deployment.sources,
    state: (source) => platform.state(source),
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
  };
}
