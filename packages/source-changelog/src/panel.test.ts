import assert from "node:assert/strict";
import { test } from "node:test";

import type { LocaleId, PageContext } from "@tracker/engine";
import { manualClock, memorySourceState } from "@tracker/engine/memory";
import { recordingLogger, testLocale } from "@tracker/engine/testing";

import { github, page, parseConfig } from "./config.ts";
import { recordLatest } from "./latest.ts";
import { latestPanel } from "./panel.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 1, 9);

const config = parseConfig({
  watch: [
    page("claude-code", { label: "Claude Code", pageUrl: "https://code.claude.com/changelog" }),
    github("openai/codex", { label: "Codex" }),
    ...["a", "b", "c", "d", "e"].map((name) => github(`acme/${name}`)),
  ],
});

function setup(locale: LocaleId = "ja") {
  const clock = manualClock(NOW);
  const state = memorySourceState(clock)("changelog");
  const log = recordingLogger();
  const ctx: PageContext = {
    now: () => clock.now(),
    locale: testLocale(locale),
    timeZone: "Asia/Tokyo",
    log,
    sitePath: (path) => path,
    state,
    identity: null,
    entries: {
      get: () => Promise.resolve(null),
      reading: () => Promise.resolve(null),
      deliveries: () => Promise.resolve([]),
    },
  };
  return { state, ctx, log };
}

test("the panel is left out until a release with a version has been seen", async () => {
  const { ctx } = setup();
  assert.equal(await latestPanel(config).render(ctx), null);
});

test("the panel lists the six most recently seen tools, newest first, under their labels", async () => {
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
  assert.deepEqual(figures, ["0.52", "2.4.0", "1.0", "1.1", "1.2", "1.3"]);
  assert.ok(panel.html.includes(`<span class="figure-label">Codex</span>`));
  assert.ok(panel.html.includes(`datetime="${new Date(NOW - HOUR).toISOString()}"`));
  assert.ok(!panel.html.includes("9.9"));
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
  assert.deepEqual((await state.get("latest", "claude-code"))?.value, newer);
  const undated = { figure: "2.1", publishedAt: null, seenAt: NOW };
  await recordLatest(state, "claude-code", undated);
  assert.deepEqual((await state.get("latest", "claude-code"))?.value, undated);
});
