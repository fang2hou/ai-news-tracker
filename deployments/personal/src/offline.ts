import { readFileSync } from "node:fs";

import { offlineIssue } from "@tracker/digest";
import type { Deployment, GuardedFetch, Identity, Llm, LocaleId } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import { answeringLlm, fakeFetch } from "@tracker/engine/testing";
import type { CannedResponse, FakeFetch } from "@tracker/engine/testing";
import type { Logger } from "@tracker/kernel";
import { pack } from "@tracker/locale";
import { memoryRun } from "@tracker/platform-memory";
import type { MemoryRun } from "@tracker/platform-memory";
import { offlineRelease } from "@tracker/source-changelog";
import { offlineHackerNews, offlineScreen, offlineStory } from "@tracker/source-hn";
import type { OfflineHackerNews } from "@tracker/source-hn";
import { offlineSubmission } from "@tracker/source-submissions";
import { createSite } from "@tracker/site";

import { SECRETS, composition } from "./composition.ts";

// The personal composition with everything that would leave the machine replaced: the saved
// pages and GitHub answers and a scripted Hacker News instead of the network, a model that
// answers from what it is given, and made-up secrets. The end-to-end test and the local run both
// start here.

// Just after the fixtures were saved, at noon in Tokyo, while the newest saved releases are still
// fresh.
export const OFFLINE_EPOCH = Date.UTC(2026, 11, 1, 3, 0);

export const PAGE_URLS = {
  claudeCode: "https://code.claude.com/docs/en/changelog.md",
  chatgpt: "https://learn.chatgpt.com/docs/changelog",
  antigravity: "https://antigravity.google/docs/changelog.md",
  rex: "https://www.superlogical.com/rex/changelog",
  cursor: "https://cursor.com/changelog/rss.xml",
} as const;

const REPOS = [
  "can1357/oh-my-pi",
  "stablyai/orca",
  "earendil-works/pi",
  "anomalyco/opencode",
] as const;

export function releasesUrl(repo: string): string {
  return `https://api.github.com/repos/${repo}/releases?per_page=20`;
}

export const WEBHOOKS = {
  news: "https://discord.com/api/webhooks/100/offline-news-token",
  maintainer: "https://discord.com/api/webhooks/200/offline-maintainer-token",
} as const;

// Where the Discord output posts: the webhook under API v10, with `wait=true` and
// `with_components=true`.
export function postUrl(webhook: string): string {
  return `${webhook.replace("/api/webhooks/", "/api/v10/webhooks/")}?wait=true&with_components=true`;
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
    [PAGE_URLS.rex]: { body: fixture("rex.html.txt") },
    [PAGE_URLS.cursor]: { body: fixture("cursor.rss.txt") },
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

export { storyPageUrl } from "@tracker/source-hn";
export type { OfflineHackerNews, OfflineStory } from "@tracker/source-hn";

export interface OfflineModel extends Llm {
  // The title of every release it was asked to read, in order.
  readonly titles: string[];
  // The title of every Hacker News story it was asked to read, in order.
  readonly stories: string[];
  // The id of every story the title screen asked about, in order.
  readonly screened: string[];
  // The address of every submission it was asked to read, in order.
  readonly submissions: string[];
  // How many digest issues it was asked to write.
  readonly issues: number;
}

/**
 * A model that needs no network, from each source's own offline answers, writing in `locale`.
 * On the Hacker News title screen it calls every story core. On a Hacker News story it restates
 * the page and the first comment. On a submission it restates the text or the note. On a
 * changelog release it restates the first three list items of the notes. On a digest it writes
 * one section on the weightiest item. Every summary says it is an offline reading.
 */
export function offlineModel(locale: LocaleId): OfflineModel {
  const titles: string[] = [];
  const stories: string[] = [];
  const screened: string[] = [];
  const submissions: string[] = [];
  let issues = 0;
  const llm = answeringLlm(({ role, prompt }) => {
    const screen = offlineScreen(role, prompt);
    if (screen !== null) {
      screened.push(...screen.ids);
      return screen.answer;
    }
    const story = offlineStory(prompt, locale);
    if (story !== null) {
      stories.push(story.title);
      return story.answer;
    }
    const submission = offlineSubmission(prompt, locale);
    if (submission !== null) {
      submissions.push(submission.url);
      return submission.answer;
    }
    const release = offlineRelease(prompt, locale);
    if (release !== null) {
      titles.push(release.title);
      return release.answer;
    }
    const issue = offlineIssue(prompt, locale);
    if (issue !== null) {
      issues += 1;
      return issue;
    }
    return undefined;
  });
  return {
    titles,
    stories,
    screened,
    submissions,
    get issues() {
      return issues;
    },
    object: (request) => llm.object(request),
  };
}

export interface OfflineRun extends MemoryRun {
  readonly fetch: FakeFetch;
  readonly hackerNews: OfflineHackerNews;
  readonly model: OfflineModel;
}

export interface OfflineOptions {
  readonly log?: Logger;
  // Keep only these sources, and the routes from them.
  readonly sources?: readonly string[];
  // Who sent a request: the memory platform identifies nobody unless given this.
  readonly identify?: (request: Request) => Promise<Identity | null>;
  // Runs the composition in another locale, so the site and the offline model write in it.
  readonly locale?: LocaleId;
  // Stands between the composition and the offline model, to change what some reads answer.
  readonly model?: (offline: OfflineModel) => Llm;
}

export function offlineRun(options: OfflineOptions = {}): OfflineRun {
  const clock = manualClock(OFFLINE_EPOCH);
  const saved = fixtureFetch();
  const hackerNews = offlineHackerNews(clock, OFFLINE_EPOCH);
  const answered: GuardedFetch = async (url, init) => hackerNews.answer(url) ?? saved(url, init);
  const fetch: FakeFetch = Object.assign(answered, {
    calls: saved.calls,
    on: (url: string, response: Parameters<FakeFetch["on"]>[1]) => saved.on(url, response),
  });
  const locale = options.locale === undefined ? null : pack(options.locale);
  const composed = composition(() => wrapped);
  const model = offlineModel(locale?.id ?? composed.locale.id);
  const wrapped = options.model?.(model) ?? model;
  const full: Deployment = locale === null ? composed : { ...composed, locale };
  const keep = options.sources;
  const deployment: Deployment =
    keep === undefined
      ? full
      : {
          ...full,
          sources: full.sources.filter((source) => keep.includes(source.id)),
          routes: full.routes.filter((route) => keep.includes(route.from)),
        };
  const run = memoryRun(deployment, {
    site: createSite,
    clock,
    fetch,
    secrets: OFFLINE_SECRETS,
    ...(options.identify === undefined ? {} : { identify: options.identify }),
    ...(options.log === undefined ? {} : { log: options.log }),
  });
  return { ...run, fetch, hackerNews, model };
}
