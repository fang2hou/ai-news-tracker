import assert from "node:assert/strict";
import { test } from "node:test";

import { manualClock } from "../memory/clock.ts";
import { memorySecrets } from "../memory/secrets.ts";
import { pollContext, readContext } from "./context.ts";
import { recordingEntries } from "./entries.ts";
import { fakeFetch } from "./fetch.ts";
import { scriptedLlm } from "./llm.ts";
import { testLocale } from "./locale.ts";
import { recordingLogger } from "./logger.ts";
import { TEST_EPOCH } from "./rows.ts";

test("readContext assembles working defaults on one clock", async () => {
  const ctx = readContext();
  assert.equal(ctx.now(), TEST_EPOCH);
  assert.ok(ctx.deadline > TEST_EPOCH);
  await ctx.state.put("p", "k", 1, { expiresAt: TEST_EPOCH + 1 });
  assert.equal((await ctx.state.get("p", "k"))?.value, 1);
  const key = await ctx.blobs.put(new TextEncoder().encode("x"));
  assert.notEqual(await ctx.blobs.get(key), null);
  await assert.rejects(ctx.secrets.get("ANY"), { code: "secret_missing" });
  await assert.rejects(ctx.fetch("https://example.com/"), { code: "internal" });
  assert.equal(ctx.locale.id, "en");
});

test("readContext takes any part and drives state expiry from the given clock", async () => {
  const clock = manualClock(5000);
  const llm = scriptedLlm();
  const fetch = fakeFetch();
  const log = recordingLogger();
  const ctx = readContext({
    clock,
    llm,
    fetch,
    log,
    deadline: 1,
    locale: testLocale("ja"),
    secrets: memorySecrets({ KEY: "v" }),
  });
  assert.equal(ctx.llm, llm);
  assert.equal(ctx.fetch, fetch);
  assert.equal(ctx.deadline, 1);
  assert.equal(ctx.locale.id, "ja");
  assert.equal(await ctx.secrets.get("KEY"), "v");
  await ctx.state.put("p", "k", 1, { expiresAt: 6000 });
  clock.set(6000);
  assert.equal(ctx.now(), 6000);
  assert.equal(await ctx.state.get("p", "k"), null);
  ctx.log.child({ source: "alpha" }).info("read.done", { id: 1 });
  assert.deepStrictEqual(log.records, [
    { level: "info", event: "read.done", fields: { source: "alpha", id: 1 } },
  ]);
});

test("pollContext keeps sources' state apart and accepts recording entries", async () => {
  const entries = recordingEntries<{ n: number }>({ source: "beta" });
  const clock = manualClock(TEST_EPOCH);
  const ctx = pollContext({ source: "beta", clock, entries });
  assert.equal(ctx.entries, entries);
  await ctx.entries.propose({
    key: "k",
    url: "https://example.com/k",
    title: "k",
    publishedAt: null,
    tags: [],
    facts: { n: 1 },
    origin: { name: "Beta", icon: null },
    figure: null,
  });
  assert.equal(entries.proposals.length, 1);
  const defaults = pollContext();
  assert.equal(await defaults.entries.get("k"), null);
});

test("testLocale shows the key and its variables", () => {
  const locale = testLocale();
  assert.equal(locale.label("tier"), "tier");
  assert.equal(locale.label("tier", { tier: 2, b: "x" }), "tier(b=x, tier=2)");
});
