import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId, routeId } from "@tracker/engine";
import type { Identity } from "@tracker/engine";
import { entryRow, fakeHash, issueRow, recordingLogger } from "@tracker/engine/testing";
import { pack } from "@tracker/locale";
import { renderNotice } from "@tracker/output-discord";
import type { FetchCall } from "@tracker/engine/testing";

import { CHANGELOG_HOURS, changelogDeadline, ICONS, SECRETS } from "./composition.ts";

import {
  OFFLINE_EPOCH,
  OFFLINE_SECRETS,
  PAGE_URLS,
  WEBHOOKS,
  fixture,
  offlineRun,
  postUrl,
  releasesUrl,
  storyPageUrl,
} from "./offline.ts";
import type { OfflineRun } from "./offline.ts";

// The personal composition end to end on the memory platform: the same sources, routes,
// outputs and locale as the Worker, with saved pages, a scripted model and made-up secrets.

test("changelog alerts exclude unverified legacy OpenAI entries and stop at the age boundary", () => {
  const at = OFFLINE_EPOCH;
  const limit = CHANGELOG_HOURS * 3_600_000;
  const entry = entryRow({
    source: "changelog",
    firstSeenAt: at,
    publishedAt: at - limit + 1,
    tags: ["chatgpt", "desktop-app"],
  });
  assert.equal(changelogDeadline(entry), at + 1);
  assert.equal(changelogDeadline({ ...entry, publishedAt: at - limit }), at);
  assert.equal(changelogDeadline({ ...entry, tags: ["chatgpt"] }), 0);
  assert.equal(changelogDeadline({ ...entry, publishedAt: null, firstSeenAt: at - limit }), at);
});

const NEW_KEY = "page/claude-code/2.1.334";
const NEW_TITLE = "Claude Code 2.1.334";

const rexRelease = (
  platform: string,
  version = "1.2.3",
) => `<li class="release" id="${platform}-${version}">
  <time datetime="2026-12-01T03:31:00.000Z">1 Dec 2026</time>
  <article><h2><a href="#${platform}-${version}">Rex for ${platform} ${version}</a></h2>
  <div class="devlog-prose notes"><ul><li>New terminal feature.</li></ul></div></article></li>`;

test("new Rex macOS releases and stable iOS releases are collected, while iOS previews, Windows and Server are not", async () => {
  const run = offlineRun({ sources: ["changelog"] });
  await run.minutes(40);
  run.fetch.on(PAGE_URLS.rex, {
    body:
      rexRelease("mac") +
      rexRelease("windows") +
      rexRelease("ios") +
      rexRelease("ios", "1.2.4-preview.9") +
      rexRelease("server") +
      fixture("rex.html.txt"),
  });
  await run.minutes(60);
  assert.ok(await run.platform.store.getEntry(await entryId("changelog", "page/rex/mac-1.2.3")));
  assert.equal(
    await run.platform.store.getEntry(await entryId("changelog", "page/rex/windows-1.2.3")),
    null,
  );
  assert.ok(
    await run.platform.store.getEntry(await entryId("changelog", "page/rex-ios/ios-1.2.3")),
  );
  assert.equal(
    await run.platform.store.getEntry(
      await entryId("changelog", "page/rex-ios/ios-1.2.4-preview.9"),
    ),
    null,
  );
  assert.equal(
    await run.platform.store.getEntry(await entryId("changelog", "page/rex/server-1.2.3")),
    null,
  );
  assert.equal(
    await run.platform.store.getEntry(await entryId("changelog", "page/rex-ios/windows-1.2.3")),
    null,
  );
});

const cursorPost = (slug: string) => `<item>
  <title>Router ${slug}</title>
  <link>https://cursor.com/changelog/${slug}</link>
  <guid isPermaLink="true">https://cursor.com/changelog/${slug}</guid>
  <pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate>
  <content:encoded><![CDATA[<p>Pick a model per prompt.</p><ul><li>Routes each prompt to the model that fits it.</li></ul>]]></content:encoded>
</item>
`;

const openCodeRelease = (tag: string, hours: number) => ({
  body: `### Highlights\n\n- **A change in ${tag}**: Something readers can use.`,
  draft: false,
  html_url: `https://github.com/anomalyco/opencode/releases/tag/${tag}`,
  name: tag,
  prerelease: false,
  published_at: new Date(OFFLINE_EPOCH + hours * 3_600_000).toISOString(),
  tag_name: tag,
});

test("new Cursor posts and OpenCode releases are collected, while OpenCode's other components are not", async () => {
  const run = offlineRun({ sources: ["changelog"] });
  await run.minutes(40);
  const feed = fixture("cursor.rss.txt");
  run.fetch.on(PAGE_URLS.cursor, {
    body: feed.replace("<item>", `${cursorPost("router")}<item>`),
  });
  const repo = "anomalyco/opencode";
  run.fetch.on(releasesUrl(repo), {
    headers: { "content-type": "application/json" },
    body: JSON.stringify([
      openCodeRelease("process-daemon-v0.7.0", -1),
      openCodeRelease("cli-rs-v0.1.0-preview.1", -2),
      openCodeRelease("v2.4.4", -3),
      ...(JSON.parse(fixture("github/opencode-releases.json")) as unknown[]),
    ]),
  });
  await run.minutes(60);
  const post = await run.platform.store.getEntry(await entryId("changelog", "page/cursor/router"));
  assert.equal(post?.title, "Cursor: Router router");
  assert.deepEqual(post?.origin, { name: "Cursor", icon: ICONS.cursor });
  assert.equal(post.figure, null);
  const release = await run.platform.store.getEntry(
    await entryId("changelog", "github/anomalyco/opencode/v2.4.4"),
  );
  assert.equal(release?.title, "OpenCode v2.4.4");
  assert.deepEqual(release.origin, { name: repo, icon: ICONS.openCode });
  assert.equal(release.figure, "2.4.4");
  for (const tag of ["process-daemon-v0.7.0", "cli-rs-v0.1.0-preview.1"]) {
    assert.equal(
      await run.platform.store.getEntry(await entryId("changelog", `github/${repo}/${tag}`)),
      null,
    );
  }
});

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

// Every entry on the timeline that notifies: on these routes, each is posted to the news webhook
// exactly once.
async function notified(run: OfflineRun): Promise<number> {
  const timeline = await run.platform.store.listTimeline({ limit: 50 });
  return timeline.entries.filter(
    (entry) =>
      entry.outcome === "notify" &&
      (entry.source !== "changelog" || changelogDeadline(entry) > OFFLINE_EPOCH),
  ).length;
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

test("the personal composition, from a new release to a live send, an edit, and a failing page", async () => {
  const log = recordingLogger();
  const run = offlineRun({ log });
  const route = routeId(run.deployment.routes[0] ?? assert.fail("no route"));

  // Cold start: each page and repository offers its newest dated release. Every fresh one is
  // planned on the route, paced ten minutes apart, and posted to the news webhook.
  await run.minutes(90);
  const cold = await run.platform.store.listTimeline({ limit: 50 });
  assert.equal(cold.entries.length, 11);
  assert.deepEqual(
    cold.entries
      .filter((entry) => entry.origin.icon === ICONS.openCode || entry.origin.icon === ICONS.cursor)
      .map((entry) => entry.key)
      .toSorted(),
    ["github/anomalyco/opencode/v2.4.3", "page/cursor/build-live-apps"],
  );
  const rexEntries = cold.entries.filter((entry) => entry.origin.icon === ICONS.rex);
  assert.ok(rexEntries.length > 0);
  assert.ok(
    rexEntries.every(
      (entry) => entry.key.startsWith("page/rex/mac-") || entry.key.startsWith("page/rex-ios/ios-"),
    ),
  );
  assert.equal(rexEntries.filter((entry) => entry.key.startsWith("page/rex-ios/")).length, 1);
  const orca = cold.entries.find((entry) => entry.origin.icon === ICONS.orca);
  assert.ok(orca !== undefined);
  const icons = new Set<string>(Object.values(ICONS));
  let announced = 0;
  for (const entry of cold.entries) {
    assert.ok(entry.origin.icon !== null && icons.has(entry.origin.icon), entry.key);
    const planned = await deliveries(run, entry.id);
    if (entry.outcome === "notify" && planned[0]?.state === "expired") {
      assert.ok(changelogDeadline(entry) <= planned[0].updatedAt);
    } else if (entry.outcome === "notify") {
      assert.deepEqual(
        planned.map((one) => [one.route, one.state, one.dryRun]),
        [[route, "sent", false]],
        entry.key,
      );
      announced += 1;
    } else {
      assert.equal(entry.outcome, "timeline", entry.key);
      assert.deepEqual(planned, [], entry.key);
    }
  }

  // A new release is collected, read, judged, listed and sent exactly once.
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
  assert.ok(timeline.html.includes(`${ICONS.orca}?v=20261211c`));
  assert.ok(timeline.html.includes(`<span class="figure-label">orca</span>`));
  assert.ok((await run.page(`/e/${orca.id}`)).html.includes(`${ICONS.orca}?v=20261211c`));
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
    [[route, "sent", false, 2]],
  );
  assert.equal(calls(run, WEBHOOKS.news).length, announced + 1);
  assert.ok(String(calls(run, WEBHOOKS.news).at(-1)?.init?.body).includes(NEW_TITLE));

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
    [["sent", false]],
  );
  assert.equal(calls(run, WEBHOOKS.news).length, announced + 1);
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

  // Each notified release reached the news channel once, and nothing failed along the way.
  assert.equal(calls(run, WEBHOOKS.news).length, announced + 1);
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

test("Hacker News in the personal composition: a hot story qualifies, is read with its discussion, is listed, shows its line on the trend page, and is sent once", async () => {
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

  // Sent once, to the news webhook.
  const sent = await run.platform.store.listDeliveries(id);
  assert.deepEqual(
    sent.map((one) => [one.route, one.state, one.dryRun]),
    [[route, "sent", false]],
  );

  // It leaves the front page: it is still followed, and listed below the board with its line.
  run.hackerNews.board = run.hackerNews.board.filter((one) => one !== hot);
  await run.minutes(10);
  const after = await run.page("/s/hn/trend");
  const left = after.html.indexOf(`<h2 id="left-title">已离开首页的话题</h2>`);
  assert.ok(left > 0);
  assert.ok(after.html.slice(left).includes(`coding agent ${hot}`));
  assert.equal(sparklines(after.html.slice(left)).length, 1);
  assert.ok(run.hackerNews.calls.some((url) => url.includes(`story_${hot}`)));

  await run.minutes(60);
  assert.equal((await run.platform.store.listDeliveries(id)).length, 1);
  const news = calls(run, WEBHOOKS.news);
  assert.equal(news.length, await notified(run));
  assert.equal(
    news.filter((call) => String(call.init?.body).includes(`coding agent ${hot}`)).length,
    1,
  );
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
    [[changelogRoute, "sent", false]],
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
  assert.equal(calls(run, WEBHOOKS.news).length, await notified(run));
});

const KEYBOARD = "https://diary.example.com/new-keyboard";
const REVIEW = "https://blog.example.com/agent-review";
const html = (body: string) => ({ headers: { "content-type": "text/html; charset=utf-8" }, body });

test("submissions in the personal composition: submitted on the form, declined with its card, published and sent once, and published anyway only by someone identified", async () => {
  const log = recordingLogger();
  let asking: Identity | null = null;
  const run = offlineRun({ log, identify: () => Promise.resolve(asking) });
  const route = routeFrom(run, "submissions");
  const passphrase = OFFLINE_SECRETS[SECRETS.submissionsPassphrase] ?? assert.fail("no passphrase");
  run.fetch.on(
    KEYBOARD,
    html(
      `<html><head><title>I bought a new keyboard</title></head><body><article><p>I bought a new keyboard, and these are my feelings about typing on it.</p></article></body></html>`,
    ),
  );
  run.fetch.on(
    REVIEW,
    html(
      `<html><head><title>Letting an agent review its own pull requests</title></head><body><article><p>We measured review latency for six weeks after an agent became the first reviewer.</p></article></body></html>`,
    ),
  );

  // A wrong passphrase proposes nothing.
  const wrong = await run.post("/s/submissions/submit", { url: KEYBOARD, passphrase: "wrong" });
  assert.equal(wrong.status, 303);
  assert.match(wrong.location ?? "", /^\/s\/submissions\/\?error=passphrase&url=/u);
  assert.equal(await run.platform.store.getEntry(await entryId("submissions", KEYBOARD)), null);

  // Submitted through the action, then read with the offline model on the engine's normal path:
  // declined, with its review on the page.
  const submitted = await run.post("/s/submissions/submit", {
    url: `${KEYBOARD}?utm_source=chat#top`,
    note: "Worth a look?",
    passphrase,
  });
  assert.equal(submitted.status, 303);
  const back = submitted.location ?? assert.fail("no location");
  assert.match(
    back,
    /^\/s\/submissions\/\?url=https%3A%2F%2Fdiary\.example\.com%2Fnew-keyboard#s-[0-9a-f]{16}$/u,
  );
  await run.minutes(2);
  const keyboard = await run.platform.store.getEntry(await entryId("submissions", KEYBOARD));
  assert.ok(keyboard !== null);
  assert.equal(keyboard.status, "discarded");
  assert.equal(keyboard.outcome, "discard");
  assert.deepEqual(keyboard.origin, { name: "diary.example.com", icon: null });
  assert.deepEqual(run.model.submissions, [KEYBOARD]);
  assert.deepEqual(await run.platform.store.listDeliveries(keyboard.id), []);
  const declined = await run.page(back);
  assert.equal(declined.status, 200);
  const card = declined.html.replaceAll(/\s+/gu, " ");
  for (const text of [
    "未收录</summary>",
    `<p class="card-title">未收录的原因</p>`,
    `<p class="card-reason">判断对开发的影响较小。</p>`,
    "<dt>主题相关度</dt>",
    "离线示例：不会改变工作方式",
    "收录门槛：3 及以上",
  ]) {
    assert.ok(card.includes(text), text);
  }
  assert.match(card, /<details class="status-toggle"\s*>/u);
  assert.ok(!card.includes("还是要推送"));

  // A second link is published and sent once.
  await run.post("/s/submissions/submit", { url: REVIEW, passphrase });
  await run.minutes(15);
  const review = await run.platform.store.getEntry(await entryId("submissions", REVIEW));
  assert.ok(review !== null);
  assert.equal(review.status, "listed");
  assert.equal(review.outcome, "notify");
  assert.equal(review.tier, 3);
  assert.deepEqual(
    (await run.platform.store.listDeliveries(review.id)).map((one) => [
      one.route,
      one.state,
      one.dryRun,
    ]),
    [[route, "sent", false]],
  );
  assert.ok((await run.page("/")).html.includes(`/e/${review.id}`));

  // Publishing anyway is refused without an identity, and changes nothing.
  const verdicts = (await run.platform.store.listVerdicts(keyboard.id)).length;
  const refused = await run.post("/s/submissions/force", { url: KEYBOARD });
  assert.equal(refused.status, 403);
  assert.equal((await run.platform.store.getEntry(keyboard.id))?.status, "discarded");
  assert.equal((await run.platform.store.listVerdicts(keyboard.id)).length, verdicts);

  // With a test identity the card offers it, and it publishes and sends the entry once.
  asking = { id: "owner", name: "Owner" };
  const offered = await run.site(new Request(new URL(back, run.deployment.siteOrigin)));
  assert.equal(offered.headers.get("cache-control"), "private, no-store");
  assert.ok((await offered.text()).includes("还是要推送"));
  const forced = await run.post("/s/submissions/force", { url: KEYBOARD });
  assert.equal(forced.status, 303);
  const promoted = await run.platform.store.getEntry(keyboard.id);
  assert.equal(promoted?.status, "listed");
  assert.equal(promoted.outcome, "notify");
  assert.deepEqual((await run.platform.store.listVerdicts(keyboard.id)).at(-1)?.inputs, {
    by: { id: "owner", name: "Owner" },
  });
  await run.minutes(15);
  await run.post("/s/submissions/force", { url: KEYBOARD });
  await run.minutes(15);
  assert.deepEqual(
    (await run.platform.store.listDeliveries(keyboard.id)).map((one) => [
      one.route,
      one.state,
      one.dryRun,
    ]),
    [[route, "sent", false]],
  );
  const entryPage = await run.page(`/e/${keyboard.id}`);
  assert.ok(
    entryPage.html
      .replaceAll(/\s+/gu, " ")
      .includes("<dt>决定推送的人</dt> <dd><span>Owner</span></dd>"),
  );
  asking = null;

  // The MCP endpoint answers through the site with the bearer token, and only with it.
  const mcp = (authorization: string) =>
    run.site(
      new Request(new URL("/s/submissions/mcp", run.deployment.siteOrigin), {
        method: "POST",
        headers: { "content-type": "application/json", authorization },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
  const token = OFFLINE_SECRETS[SECRETS.submissionsMcpToken] ?? assert.fail("no token");
  const listed = (await (await mcp(`Bearer ${token}`)).json()) as {
    result: { tools: { name: string }[] };
  };
  assert.deepEqual(
    listed.result.tools.map((tool) => tool.name),
    ["submit_item", "list_submissions", "get_submission"],
  );
  assert.equal((await mcp("Bearer wrong")).status, 401);

  await run.minutes(10);
  assert.equal(calls(run, WEBHOOKS.news).length, await notified(run));
  assert.deepEqual(
    log.records.filter((record) => record.level === "error").map((record) => record.event),
    [],
  );
});

test("the morning brief covers the day's listed entries, comes out at eight, is sent once to the news channel, and a quiet day sends nothing", async () => {
  const run = offlineRun({ sources: ["changelog"] });
  const store = run.platform.store;
  await run.minutes(90);
  const listed = (await store.listTimeline({ limit: 50 })).entries;
  assert.ok(listed.some((entry) => entry.tier !== null));
  const sentBefore = calls(run, WEBHOOKS.news).length;

  // The window closes at 07:30 in Tokyo, when the brief is written; it is out at 08:00.
  const closes = Date.parse("2026-12-02T07:30:00+09:00");
  await run.minutes(Math.ceil((closes - run.platform.clock.now()) / 60_000) + 5);
  const issue = await store.getIssue("daily:2026-12-02");
  assert.equal(issue?.state, "written");
  assert.equal(issue?.sendState, "pending");
  assert.equal(issue?.itemCount, listed.length);
  assert.equal(run.model.issues, 1);
  assert.equal(calls(run, WEBHOOKS.news).length, sentBefore);
  assert.equal((await run.page("/d/daily/2026-12-02")).status, 404);

  await run.minutes(30);
  const posts = calls(run, WEBHOOKS.news).slice(sentBefore);
  assert.equal(posts.length, 1);
  const posted = JSON.parse(String(posts[0]?.init?.body)) as {
    embeds: { title: string; url: string; description: string }[];
  };
  const url = `${run.deployment.siteOrigin}/d/daily/2026-12-02`;
  assert.equal(posted.embeds[0]?.url, url);
  assert.match(posted.embeds[0]?.title ?? "", /^日报 · 12月2日/u);
  const headline = issue?.body?.headline ?? assert.fail("no headline");
  assert.match(headline, /^离线示例：/u);
  assert.match(posted.embeds[0]?.description ?? "", /^\*\*离线示例\*\*\n离线示例段落。/u);
  assert.ok(!(posted.embeds[0]?.description ?? "").includes(`**${headline}**`));
  assert.equal((await store.getIssue("daily:2026-12-02"))?.sendState, "sent");

  const page = await run.page("/d/daily/2026-12-02");
  assert.equal(page.status, 200);
  assert.match(page.html, /<h2 class="issue-title">12月2日日报<\/h2>/u);
  assert.match(page.html, /<title>12月2日日报 · /u);
  assert.match(page.html, /<a class="issue-ref" href="\/e\/[0-9a-f]{64}">/u);
  assert.match(
    (await run.page("/d/daily")).html,
    /href="\/d\/daily\/2026-12-02"\s*>12月2日日报<\/a/u,
  );
  assert.match((await run.page("/")).html, /<a href="\/d\/daily"/u);

  // Nothing new is listed the next day: no brief is written, and nothing is sent.
  await run.minutes(24 * 60);
  const quiet = await store.getIssue("daily:2026-12-03");
  assert.equal(quiet?.state, "skipped");
  assert.equal(run.model.issues, 1);
  assert.equal(calls(run, WEBHOOKS.news).length, sentBefore + 1);
  assert.equal((await run.page("/d/daily/2026-12-03")).status, 404);
});

// A written morning brief of 2026-12-02 with one section, put in the store before its period
// opens, so the engine sends it at eight through the Discord output to the fake news webhook.
async function oversizedBrief(text: string, refs: number) {
  const run = offlineRun({ sources: ["changelog"] });
  const store = run.platform.store;
  const windowEnd = Date.parse("2026-12-02T07:30:00+09:00");
  const publishAt = windowEnd + 30 * 60_000;
  await store.insertIssue(
    issueRow({
      digest: "daily",
      period: "2026-12-02",
      windowStart: windowEnd - 24 * 3_600_000,
      windowEnd,
      publishAt,
      staleAt: windowEnd + 4 * 3_600_000,
      state: "written",
      wakeAt: publishAt,
      writtenAt: windowEnd,
      itemCount: refs,
      sendState: "pending",
      body: {
        headline: "离线示例：超长日报",
        lede: null,
        sections: [
          {
            heading: "编码代理",
            paragraphs: [
              {
                text,
                refs: Array.from({ length: refs }, (_, n) => ({
                  entry: fakeHash(`brief-${String(n)}`),
                  label: `第 ${String(n + 1)} 条：一个相当长的条目标题，写到四十八个字符的上限附近`,
                })),
              },
            ],
          },
        ],
      },
    }),
  );
  await run.minutes(Math.ceil((publishAt - run.platform.clock.now()) / 60_000) + 5);
  const posts = calls(run, WEBHOOKS.news)
    .map(
      (call) =>
        JSON.parse(String(call.init?.body)) as {
          embeds: { title: string; url: string; description?: string }[];
          components: { components: { url: string }[] }[];
        },
    )
    .filter((payload) => payload.embeds[0]?.title.startsWith("日报"));
  return { issue: await store.getIssue("daily:2026-12-02"), posts, run };
}

test("a morning brief too long with all its links is sent once with fewer of them", async () => {
  // Within the daily answer's bounds: a paragraph under 1,500 characters, citing 20 items.
  const text = `${"段".repeat(1400)}。`;
  const { issue, posts, run } = await oversizedBrief(text, 20);
  assert.equal(issue?.sendState, "sent");
  assert.equal(posts.length, 1);
  const [embed] = posts[0]?.embeds ?? [];
  assert.equal(embed?.title, "日报 · 12月2日 周三");
  const description = embed?.description ?? "";
  assert.ok(description.startsWith(`**编码代理**\n${text}\n↳ [第 1 条`));
  const shown = description.match(/\]\(https:/gu)?.length ?? 0;
  assert.ok(shown > 0 && shown < 20, String(shown));
  assert.ok(description.length <= 4096);
  assert.equal(embed?.url, `${run.deployment.siteOrigin}/d/daily/2026-12-02`);
});

test("a morning brief whose paragraph cannot fit a message is sent once as its title and link", async () => {
  const { issue, posts, run } = await oversizedBrief(`${"#".repeat(2100)}。`, 3);
  assert.equal(issue?.sendState, "sent");
  assert.equal(posts.length, 1);
  const url = `${run.deployment.siteOrigin}/d/daily/2026-12-02`;
  const [embed] = posts[0]?.embeds ?? [];
  assert.equal(embed?.title, "日报 · 12月2日 周三");
  assert.equal(embed?.description, undefined);
  assert.equal(embed?.url, url);
  assert.equal(posts[0]?.components[0]?.components[0]?.url, url);
  assert.equal((await run.page("/d/daily/2026-12-02")).status, 200);
});

test("the weekly report is written on Monday morning from the week's originals, comes out on the site at nine and is never sent", async () => {
  const run = offlineRun({ sources: ["changelog"] });
  const store = run.platform.store;
  await run.minutes(90);
  const listed = (await store.listTimeline({ limit: 50 })).entries;
  assert.ok(listed.some((entry) => (entry.tier ?? 0) >= 2));

  // The week closes on Monday at 07:30 in Tokyo; writing begins at 08:00 and it is out at 09:00.
  const writes = Date.parse("2026-12-07T08:00:00+09:00");
  await run.minutes(Math.ceil((writes - run.platform.clock.now()) / 60_000) + 5);
  const issue = await store.getIssue("weekly:2026-12-07");
  assert.equal(issue?.state, "written");
  assert.equal(issue?.sendState, null);
  assert.equal(issue?.draftRef, null);
  assert.match(issue?.body?.headline ?? "", /^离线示例：/u);
  assert.equal((await run.page("/d/weekly/2026-12-07")).status, 404);
  const sent = calls(run, WEBHOOKS.news).length;

  await run.minutes(60);
  const page = await run.page("/d/weekly/2026-12-07");
  assert.equal(page.status, 200);
  assert.match(
    page.html,
    /<div class="edge-title on-gold">\s*<h1>[^]*?<span>周报<\/span\s*><\/h1>\s*<\/div>/u,
  );
  assert.match(page.html, /<h2 class="issue-title">12月7日周报<\/h2>/u);
  assert.match(page.html, /<title>12月7日周报 · /u);
  assert.match(
    (await run.page("/d/weekly")).html,
    /<span>周报<\/span\s*><\/h1>\s*<\/div>[\s\S]*?>12月7日周报<\/a/u,
  );
  assert.match(page.html, /<a class="issue-ref" href="\/e\/[0-9a-f]{64}">/u);
  assert.match((await run.page("/")).html, /<a href="\/d\/weekly"/u);
  assert.equal(calls(run, WEBHOOKS.news).length, sent);
});
