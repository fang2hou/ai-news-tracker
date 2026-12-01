import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId, routeId } from "@tracker/engine";
import { recordingLogger } from "@tracker/engine/testing";
import { pack } from "@tracker/locale";
import { renderNotice } from "@tracker/output-discord";
import type { FetchCall } from "@tracker/engine/testing";

import { PAGE_URLS, WEBHOOKS, fixture, offlineRun, postUrl } from "./offline.ts";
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
  for (const entry of cold.entries) {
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
