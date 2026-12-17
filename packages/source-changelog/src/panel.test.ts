import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry, LocaleId, PageContext, Reading } from "@tracker/engine";
import { manualClock, memorySourceState } from "@tracker/engine/memory";
import { entryRow, readingRow, recordingLogger, testLocale } from "@tracker/engine/testing";

import { github, page, parseConfig } from "./config.ts";
import { readLatest, recordLatest } from "./latest.ts";
import { latestPanel } from "./panel.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 1, 9);

const config = parseConfig({
  watch: [
    page("claude-code", { label: "Claude Code", pageUrl: "https://code.claude.com/changelog" }),
    github("openai/codex", { label: "Codex", icon: "/assets/icons/codex.png" }),
    ...["a", "b", "c", "d", "e"].map((name) => github(`acme/${name}`)),
  ],
});

function setup(
  locale: LocaleId = "ja",
  entries: Readonly<Record<string, { entry: Entry; reading: Reading | null }>> = {},
) {
  const clock = manualClock(NOW);
  const state = memorySourceState(clock)("changelog");
  const log = recordingLogger();
  const ctx: PageContext = {
    now: () => clock.now(),
    locale: testLocale(locale),
    timeZone: "Asia/Tokyo",
    log,
    sitePath: (path) => `/news${path}`,
    state,
    identity: null,
    entries: {
      get: (key) => Promise.resolve(entries[key]?.entry ?? null),
      reading: (key) => Promise.resolve(entries[key]?.reading ?? null),
      deliveries: () => Promise.resolve([]),
    },
  };
  return { state, ctx, log };
}

test("the panel is left out until a release with a version has been seen", async () => {
  const { ctx } = setup();
  assert.equal(await latestPanel(config).render(ctx), null);
});

test("the panel lists all observed watched tools, newest first, under their labels", async () => {
  const { state, ctx } = setup();
  await recordLatest(state, "claude-code", {
    figure: "2.4.0",
    publishedAt: null,
    seenAt: NOW - HOUR,
  });
  await recordLatest(state, "openai/codex", { figure: "0.52", publishedAt: null, seenAt: NOW });
  for (const [i, name] of ["a", "b", "c", "d", "e"].entries()) {
    await recordLatest(state, `acme/${name}`, {
      figure: `1.${i}`,
      publishedAt: null,
      seenAt: NOW - (10 + i) * HOUR,
    });
  }
  await recordLatest(state, "gone/repo", { figure: "9.9", publishedAt: null, seenAt: NOW });
  const panel = await latestPanel(config).render(ctx);
  assert.ok(panel !== null);
  assert.equal(panel.title, "ウォッチ中のツール");
  const figures = [...panel.html.matchAll(/<span class="figure">([^<]+)<\/span>/gu)].map(
    (match) => match[1],
  );
  assert.deepEqual(figures, ["0.52", "2.4.0", "1.0", "1.1", "1.2", "1.3", "1.4"]);
  assert.ok(panel.html.includes(`<span class="figure-label">Codex</span>`));
  assert.match(panel.html, /<img\s+src="\/assets\/icons\/codex\.png\?v=20261211c"\s+alt=""/u);
  assert.ok(panel.html.includes(`datetime="${new Date(NOW - HOUR).toISOString()}"`));
  assert.ok(!panel.html.includes("9.9"));
  assert.ok(panel.html.includes(`<p class="figure-count">7 件</p>`));
});

test("a partial latest page needs no per-watch reads", async () => {
  const { state, ctx } = setup("en");
  await recordLatest(state, "openai/codex", { figure: "0.52", publishedAt: null, seenAt: NOW });
  const checked: string[] = [];
  const panel = await latestPanel(config).render({
    ...ctx,
    state: {
      ...state,
      get: (partition, key) => {
        checked.push(key);
        return state.get(partition, key);
      },
    },
  });
  assert.ok(panel !== null);
  assert.deepEqual(checked, []);
});

test("removed watches cannot crowd configured tools out of the panel", async () => {
  const { state, ctx } = setup("en");
  for (let i = 0; i < 120; i++) {
    await recordLatest(state, `aaa/removed-${i}`, {
      figure: "1.0",
      publishedAt: null,
      seenAt: NOW,
    });
  }
  await recordLatest(state, "openai/codex", { figure: "0.52", publishedAt: null, seenAt: NOW });
  const panel = await latestPanel(config).render(ctx);
  assert.ok(panel !== null);
  assert.ok(panel.html.includes(`<span class="figure-label">Codex</span>`));
  assert.ok(panel.html.includes(`<p class="figure-count">1 tracked</p>`));
});

test("a row opens its release's entry only when the timeline lists it with a document", async () => {
  const listed = entryRow({ source: "changelog", key: "listed", listedAt: NOW });
  const { state, ctx } = setup("en", {
    listed: { entry: listed, reading: readingRow({ entryId: listed.id }) },
    unlisted: { entry: entryRow({ source: "changelog", key: "unlisted" }), reading: null },
    empty: {
      entry: entryRow({ source: "changelog", key: "empty", listedAt: NOW }),
      reading: readingRow({ document: null, nothingReason: "nothing" }),
    },
  });
  const rows: readonly [string, string | undefined][] = [
    ["claude-code", "listed"],
    ["openai/codex", "unlisted"],
    ["acme/a", "empty"],
    ["acme/b", "unknown"],
    ["acme/c", undefined],
  ];
  for (const [i, [watch, key]] of rows.entries()) {
    await recordLatest(state, watch, {
      figure: `1.${i}`,
      ...(key === undefined ? {} : { key }),
      publishedAt: null,
      seenAt: NOW - i * HOUR,
    });
  }
  const panel = await latestPanel(config).render(ctx);
  assert.ok(panel !== null);
  const links = [...panel.html.matchAll(/<a class="figure-row" href="([^"]+)"/gu)].map(
    (match) => match[1],
  );
  assert.deepEqual(links, [`/news/e/${listed.id}`]);
  assert.equal(panel.html.match(/<span class="figure-row">/gu)?.length, 4);
  assert.ok(panel.html.includes(`<p class="figure-count">5 tracked</p>`));
});

const readAsNothing = (key: string) => ({
  entry: entryRow({ source: "changelog", key }),
  reading: readingRow({ document: null, nothingReason: "no_engineer_facing_change" }),
});

test("a latest release with no document opens the newest earlier one that has, and says so", async () => {
  // Claude Code on 2026-12-17: 2.1.349 has a document, 2.1.350 and 2.1.351 read as nothing.
  const listed = entryRow({ source: "changelog", key: "page/claude-code/2.1.349", listedAt: NOW });
  const { state, ctx } = setup("zh-CN", {
    "page/claude-code/2.1.349": { entry: listed, reading: readingRow({ entryId: listed.id }) },
    "page/claude-code/2.1.350": readAsNothing("page/claude-code/2.1.350"),
    "page/claude-code/2.1.351": readAsNothing("page/claude-code/2.1.351"),
  });
  for (const [i, figure] of ["2.1.348", "2.1.349", "2.1.350", "2.1.351"].entries()) {
    await recordLatest(state, "claude-code", {
      figure,
      key: `page/claude-code/${figure}`,
      publishedAt: NOW - HOUR,
      seenAt: NOW + i,
    });
  }
  const panel = await latestPanel(config).render(ctx);
  assert.ok(panel !== null);
  assert.ok(panel.html.includes(`<span class="figure">2.1.351</span>`));
  assert.match(panel.html, new RegExp(`<a class="figure-row" href="/news/e/${listed.id}">`, "u"));
  assert.ok(panel.html.includes(`<span class="figure-note">暂无要点 · 查看 2.1.349</span>`));
});

test("an older release published late is kept for the panel to fall back on", async () => {
  // Codex on 2026-12-11: CLI 0.177.1 (dated 12-11, empty notes) became the row, and the app's
  // 26.1209 (dated 12-10, with a document) was seen after it.
  const app = entryRow({ source: "changelog", key: "page/chatgpt/codex-2026-12-10-app" });
  const appListed = { ...app, listedAt: NOW };
  const { state, ctx } = setup("en", {
    "page/chatgpt/codex-2026-12-10-app": {
      entry: appListed,
      reading: readingRow({ entryId: app.id }),
    },
  });
  await recordLatest(state, "openai/codex", {
    figure: "0.177.1",
    key: "page/chatgpt/github-release-477730322",
    publishedAt: NOW,
    seenAt: NOW - 4 * HOUR,
  });
  await recordLatest(state, "openai/codex", {
    figure: "26.1209",
    key: "page/chatgpt/codex-2026-12-10-app",
    publishedAt: NOW - 24 * HOUR,
    seenAt: NOW,
  });
  const row = readLatest((await state.get("latest", "openai/codex"))?.value);
  assert.equal(row.figure, "0.177.1");
  assert.deepEqual(
    row.earlier?.map((release) => release.figure),
    ["26.1209"],
  );
  const panel = await latestPanel(config).render(ctx);
  assert.ok(panel !== null);
  assert.match(panel.html, new RegExp(`href="/news/e/${app.id}"`, "u"));
  assert.ok(panel.html.includes(`<span class="figure-note">No summary · opens 26.1209</span>`));
});

test("a row keeps at most five earlier releases, newest first, and links nowhere without a document", async () => {
  const { state, ctx } = setup("en");
  for (let i = 0; i < 8; i++) {
    await recordLatest(state, "acme/a", {
      figure: `1.${i}`,
      key: `github/acme/a/v1.${i}`,
      publishedAt: NOW - (8 - i) * HOUR,
      seenAt: NOW,
    });
  }
  const row = readLatest((await state.get("latest", "acme/a"))?.value);
  assert.deepEqual(
    row.earlier?.map((release) => release.figure),
    ["1.6", "1.5", "1.4", "1.3", "1.2"],
  );
  const panel = await latestPanel(config).render(ctx);
  assert.ok(panel !== null);
  assert.doesNotMatch(panel.html, /<a |figure-note/u);
});

test("a row the panel cannot read is skipped and logged", async () => {
  const { state, ctx, log } = setup("en");
  await state.put("latest", "claude-code", { figure: "" });
  await recordLatest(state, "openai/codex", { figure: "0.52", publishedAt: null, seenAt: NOW });
  const panel = await latestPanel(config).render(ctx);
  assert.equal(panel?.title, "Watched tools");
  assert.deepEqual(
    log.records.map((record) => record.event),
    ["changelog.latest_unreadable"],
  );
});

test("an older release published late does not replace a newer latest", async () => {
  const { state } = setup();
  const newer = { figure: "2.0", publishedAt: NOW - HOUR, seenAt: NOW - HOUR };
  await recordLatest(state, "claude-code", newer);
  await recordLatest(state, "claude-code", {
    figure: "1.9",
    publishedAt: NOW - 2 * HOUR,
    seenAt: NOW,
  });
  assert.deepEqual((await state.get("latest", "claude-code"))?.value, { ...newer, earlier: [] });
  const undated = { figure: "2.1", publishedAt: null, seenAt: NOW };
  await recordLatest(state, "claude-code", undated);
  assert.deepEqual((await state.get("latest", "claude-code"))?.value, {
    ...undated,
    earlier: [],
  });
});
