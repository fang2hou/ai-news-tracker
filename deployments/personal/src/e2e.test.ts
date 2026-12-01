import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { entryId, routeId } from "@tracker/engine";
import { recordingLogger } from "@tracker/engine/testing";
import { pack } from "@tracker/locale";
import { renderNotice } from "@tracker/output-discord";
import type { FetchCall } from "@tracker/engine/testing";

import { ICONS } from "./composition.ts";

import {
  OFFLINE_EPOCH,
  PAGE_URLS,
  WEBHOOKS,
  fixture,
  offlineRun,
  postUrl,
  storyPageUrl,
} from "./offline.ts";
import type { OfflineRun } from "./offline.ts";

// The personal composition end to end on the memory platform: the same sources, routes,
// outputs and locale as the Worker, with saved pages, a scripted model and made-up secrets.

const NEW_KEY = "page/claude-code/2.1.334";
const NEW_TITLE = "Claude Code 2.1.334";

const NEW_RELEASE = `**2.1.334**

December 1, 2026

**Added**

* Added \`/offline-check\` to run the release tracker's saved pages without a network connection
* Added a \`--plain\` flag to \`claude doctor\` that prints the report without colour codes
* Fixed a crash when a project's settings file was empty

`;

const EDIT = `* Changed the default of \`autoCompact\` to keep the last ten turns verbatim, so a long session no longer loses the instructions it started with
* Fixed the status line so it shows the active model after a fallback, instead of the one configured at startup
`;

// The saved Claude Code page with one release above the newest, optionally with more notes.
function claudeCodePage(extra = ""): string {
  const page = fixture("claude-code.md");
  const at = page.indexOf("**2.1.333**");
  assert.ok(at > 0);
  return `${page.slice(0, at)}${NEW_RELEASE}${extra}${extra === "" ? "" : "\n"}${page.slice(at)}`;
}

function calls(run: OfflineRun, webhook: string) {
  return run.fetch.calls.filter((call) => call.url === postUrl(webhook));
}

const reads = (run: OfflineRun, title: string): number =>
  run.model.titles.filter((one) => one === title).length;

async function deliveries(run: OfflineRun, id: string) {
  return run.platform.store.listDeliveries(id);
}

const zh = pack("zh-CN");

const colorOf = (payload: unknown): unknown =>
  (payload as { embeds?: { color?: number }[] }).embeds?.[0]?.color;

// Which maintainer card a webhook call posted, told apart the way the card itself tells them.
function severity(call: FetchCall | undefined): string {
  const posted: unknown = JSON.parse(String(call?.init?.body));
  assert.ok(JSON.stringify(posted).includes("changelog"));
  for (const kind of ["problem", "recovered"] as const) {
    if (colorOf(posted) === colorOf(renderNotice({ severity: kind, title: "t", body: "b" }, 0))) {
      return kind;
    }
  }
  return "unknown";
}

test("the personal composition, from a new release to a dry run, an edit, and a failing page", async () => {
  const log = recordingLogger();
  const run = offlineRun({ log });
  const route = routeId(run.deployment.routes[0] ?? assert.fail("no route"));

  // Cold start: each page and repository offers its newest dated release. Every fresh one is
  // planned on the dry-run route and paced ten minutes apart.
  await run.minutes(90);
  const cold = await run.platform.store.listTimeline({ limit: 50 });
  assert.equal(cold.entries.length, 7);
  const icons = new Set<string>(Object.values(ICONS));
  for (const entry of cold.entries) {
    assert.ok(entry.origin.icon !== null && icons.has(entry.origin.icon), entry.key);
    const planned = await deliveries(run, entry.id);
    if (entry.outcome === "notify") {
      assert.deepEqual(
        planned.map((one) => [one.route, one.state, one.dryRun]),
        [[route, "sent", true]],
        entry.key,
      );
    } else {
      assert.equal(entry.outcome, "timeline", entry.key);
      assert.deepEqual(planned, [], entry.key);
    }
  }

  // A new release is collected, read, judged, listed and sent as a dry run exactly once.
  run.fetch.on(PAGE_URLS.claudeCode, { body: claudeCodePage() });
  await run.minutes(45);
  const id = await entryId("changelog", NEW_KEY);
  const entry = await run.platform.store.getEntry(id);
  assert.ok(entry !== null);
  assert.equal(entry.title, NEW_TITLE);
  assert.equal(entry.status, "listed");
  assert.equal(entry.outcome, "notify");
  assert.deepEqual(entry.tags, ["claude-code"]);
  assert.deepEqual(entry.origin, { name: "Claude Code", icon: ICONS.claude });
  assert.equal(entry.figure, "2.1.334");
  assert.equal(reads(run, NEW_TITLE), 1);

  const timeline = await run.page("/");
  assert.equal(timeline.status, 200);
  assert.ok(timeline.html.includes(NEW_TITLE));
  assert.ok(timeline.html.includes(`/e/${id}`));
  const detail = await run.page(`/e/${id}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.html.includes(`<title>${NEW_TITLE}`));
  assert.ok(detail.html.includes("离线示例"));
  assert.ok(detail.html.includes("Added /offline-check to run"));
  assert.ok(detail.html.includes("https://code.claude.com/docs/en/changelog"));

  const sent = await deliveries(run, id);
  assert.deepEqual(
    sent.map((one) => [one.route, one.state, one.dryRun, one.tier]),
    [[route, "sent", true, 2]],
  );
  assert.equal(calls(run, WEBHOOKS.news).length, 0);

  // The same page again: nothing new is proposed, read or planned.
  const titles = run.model.titles.length;
  const before = (await run.platform.store.listTimeline({ limit: 50 })).entries.length;
  await run.minutes(35);
  assert.equal(run.model.titles.length, titles);
  assert.equal((await run.platform.store.listTimeline({ limit: 50 })).entries.length, before);
  assert.equal((await deliveries(run, id)).length, 1);

  // An edited release is read again and not sent again.
  run.fetch.on(PAGE_URLS.claudeCode, { body: claudeCodePage(EDIT) });
  await run.minutes(35);
  const edited = await run.platform.store.getEntry(id);
  assert.equal(edited?.revision, 2);
  assert.equal(edited.readRevision, 2);
  assert.equal(edited.status, "listed");
  assert.equal(reads(run, NEW_TITLE), 2);
  assert.deepEqual(
    (await deliveries(run, id)).map((one) => [one.state, one.dryRun]),
    [["sent", true]],
  );
  assert.equal(calls(run, WEBHOOKS.news).length, 0);
  assert.ok((await run.page("/status")).html.includes(zh.label("site.status.allHealthy")));

  // A failing page raises an incident on the status page, announced once to the maintainer.
  run.fetch.on(PAGE_URLS.claudeCode, { status: 503, body: "unavailable" });
  await run.minutes(31);
  const failing = await run.page("/status");
  assert.ok(failing.html.includes("<h2>changelog</h2>"));
  assert.ok(failing.html.includes(zh.label("site.status.stage.poll")));
  assert.ok(failing.html.includes("upstream_unavailable"));
  assert.ok(!failing.html.includes(zh.label("site.status.allHealthy")));
  await run.minutes(60);
  const problem = calls(run, WEBHOOKS.maintainer);
  assert.equal(problem.length, 1);
  assert.equal(severity(problem[0]), "problem");

  await run.minutes(120);
  assert.equal(calls(run, WEBHOOKS.maintainer).length, 1);

  // The page comes back: the incident closes and one recovery notice follows.
  run.fetch.on(PAGE_URLS.claudeCode, { body: claudeCodePage(EDIT) });
  await run.minutes(65);
  const notices = calls(run, WEBHOOKS.maintainer);
  assert.equal(notices.length, 2);
  assert.equal(severity(notices[1]), "recovered");
  assert.ok((await run.page("/status")).html.includes(zh.label("site.status.allHealthy")));
  await run.minutes(90);
  assert.equal(calls(run, WEBHOOKS.maintainer).length, 2);

  // Nothing was ever sent to the news channel, and nothing failed along the way.
  assert.equal(calls(run, WEBHOOKS.news).length, 0);
  assert.deepEqual(
    log.records.filter((record) => record.level === "error").map((record) => record.event),
    [],
  );
});

const MINUTE = 60_000;

function routeFrom(run: OfflineRun, source: string): string {
  return routeId(run.deployment.routes.find((one) => one.from === source) ?? assert.fail(source));
}

// Puts stories at the top of the offline front page and has them gain 70 points and 30
// comments every five minutes, for `polls` Hacker News polls from step `from`.
async function heatUp(
  run: OfflineRun,
  ids: readonly number[],
  polls: number,
  from = 0,
): Promise<void> {
  const news = run.hackerNews;
  const posted = run.platform.clock.now() - (30 + from * 5) * MINUTE;
  news.board = [...ids, ...news.board.filter((id) => !ids.includes(id))];
  for (let step = from; step < from + polls; step += 1) {
    for (const id of ids) {
      news.stories.set(id, {
        title: `An open-source coding agent ${id} now reviews its own pull requests`,
        points: 30 + step * 70,
        comments: 10 + step * 30,
        publishedAt: posted,
      });
    }
    await run.minutes(5);
  }
}

const sparklines = (html: string): string[] =>
  [...html.matchAll(/<svg[^>]*aria-label="([^"]*)"/gu)].map((match) => match[1] ?? "");

test("Hacker News in the personal composition: a hot story qualifies, is read with its discussion, is listed, shows its line on the trend page, and is sent once as a dry run", async () => {
  const log = recordingLogger();
  const run = offlineRun({ log });
  const route = routeFrom(run, "hn");
  const hot = 9001;
  await run.minutes(10);
  const quiet = await run.page("/s/hn/trend");
  assert.equal(quiet.status, 200);
  assert.ok(quiet.html.includes("A visual guide to how terminals render text"));
  assert.equal(
    (await run.platform.store.listTimeline({ limit: 50, source: "hn" })).entries.length,
    0,
  );

  await heatUp(run, [hot], 6);
  const id = await entryId("hn", String(hot));
  const entry = await run.platform.store.getEntry(id);
  assert.ok(entry !== null);
  assert.equal(entry.status, "listed");
  assert.equal(entry.outcome, "notify");
  assert.deepEqual(entry.tags, ["core"]);
  assert.deepEqual(entry.origin, { name: "Hacker News", icon: ICONS.hackerNews });
  assert.equal(entry.figure, null);
  assert.ok(entry.pulse !== null && entry.pulse.values.length > 0, "the story has a pulse");
  assert.equal(entry.url, storyPageUrl(hot));
  assert.equal(run.model.stories.length, 1);

  // Read with its page and its discussion.
  assert.ok(run.hackerNews.calls.includes(storyPageUrl(hot)));
  assert.ok(run.hackerNews.calls.some((url) => url.endsWith(`/item/${hot * 100 + 1}.json`)));
  const reading = await run.platform.store.getReading(entry.readingId ?? assert.fail("no reading"));
  assert.deepEqual(
    reading?.document?.blocks.map((block) => block.kind),
    ["points", "discussion"],
  );
  assert.equal(reading?.document?.links.discussion, `https://news.ycombinator.com/item?id=${hot}`);

  const timeline = await run.page("/");
  assert.ok(timeline.html.includes(`/e/${id}`));
  const detail = await run.page(`/e/${id}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.html.includes("离线示例"));

  // On the trend page with its rising line, qualified and on the timeline.
  const trend = await run.page("/s/hn/trend");
  const row = trend.html.slice(trend.html.indexOf(`coding agent ${hot}`));
  assert.ok(row.length > 0);
  assert.match(sparklines(row)[0] ?? "", /^热度从 \d+ 升至 \d+$/u);
  assert.ok(row.slice(0, row.indexOf("</tr>")).includes(`/e/${id}`));

  // Sent once, as a dry run.
  const sent = await run.platform.store.listDeliveries(id);
  assert.deepEqual(
    sent.map((one) => [one.route, one.state, one.dryRun]),
    [[route, "sent", true]],
  );

  // It leaves the front page: it is still followed, and listed below the board with its line.
  run.hackerNews.board = run.hackerNews.board.filter((one) => one !== hot);
  await run.minutes(10);
  const after = await run.page("/s/hn/trend");
  const left = after.html.indexOf("<h2>已离开首页的帖子</h2>");
  assert.ok(left > 0);
  assert.ok(after.html.slice(left).includes(`coding agent ${hot}`));
  assert.equal(sparklines(after.html.slice(left)).length, 1);
  assert.ok(run.hackerNews.calls.some((url) => url.includes(`story_${hot}`)));

  await run.minutes(60);
  assert.equal((await run.platform.store.listDeliveries(id)).length, 1);
  assert.equal(calls(run, WEBHOOKS.news).length, 0);
  assert.ok((await run.page("/status")).html.includes(zh.label("site.status.allHealthy")));
  assert.deepEqual(
    log.records.filter((record) => record.level === "error").map((record) => record.event),
    [],
  );
  // Each poll logged its requests and store operations.
  const polls = log.records.filter((record) => record.event === "hn.polled");
  assert.ok(polls.length >= 17);
  for (const poll of polls) {
    assert.ok(Number(poll.fields["requests"]) <= 4, JSON.stringify(poll.fields));
    assert.equal(poll.fields["fallbackRequests"], 0);
  }
});

test("a burst of Hacker News stories does not delay a changelog release on its own route", async () => {
  const run = offlineRun();
  const changelogRoute = routeFrom(run, "changelog");
  const hnRoute = routeFrom(run, "hn");
  // The cold start's releases go out first.
  await run.minutes(90);
  assert.ok(run.platform.clock.now() < OFFLINE_EPOCH + 2 * 60 * MINUTE);

  // Five stories run hot at once. While they wait on their route, a new release appears and is
  // found by the next changelog poll.
  const burst = [9101, 9102, 9103, 9104, 9105];
  await heatUp(run, burst, 3);
  run.fetch.on(PAGE_URLS.claudeCode, { body: claudeCodePage() });
  await heatUp(run, burst, 3, 3);
  await run.minutes(60);

  const release = await run.platform.store.listDeliveries(await entryId("changelog", NEW_KEY));
  assert.deepEqual(
    release.map((one) => [one.route, one.state, one.dryRun]),
    [[changelogRoute, "sent", true]],
  );
  const [sentRelease] = release;
  assert.ok(sentRelease !== undefined);
  // Sent within two minutes of being planned, while the burst still waited on its route.
  assert.ok(sentRelease.updatedAt - sentRelease.createdAt <= 2 * MINUTE);

  const stories = await Promise.all(
    burst.map(async (story) =>
      run.platform.store.listDeliveries(await entryId("hn", String(story))),
    ),
  );
  const sent = stories
    .flat()
    .filter((one) => one.route === hnRoute && one.state === "sent")
    .map((one) => one.updatedAt)
    .toSorted((a, b) => a - b);
  assert.equal(sent.length, burst.length);
  for (let index = 1; index < sent.length; index += 1) {
    assert.ok((sent[index] ?? 0) - (sent[index - 1] ?? 0) >= 10 * MINUTE);
  }
  assert.ok((sent[0] ?? 0) < sentRelease.updatedAt && sentRelease.updatedAt < (sent.at(-1) ?? 0));
  assert.equal(calls(run, WEBHOOKS.news).length, 0);
});

test("every icon the composition names is a file in the deployment's assets", () => {
  for (const path of Object.values(ICONS)) {
    assert.ok(existsSync(new URL(`..${path}`, import.meta.url)), path);
  }
});
