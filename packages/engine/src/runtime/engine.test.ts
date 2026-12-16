import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError, isAppError } from "@tracker/kernel";

import { deliveryId, entryId } from "../ids.ts";
import type { Deployment, Output } from "../output.ts";
import type { Job } from "../records.ts";
import type { PollContext, ReadContext, Source } from "../source.ts";
import { scriptedLlm } from "../testing/llm.ts";
import { testLocale } from "../testing/locale.ts";
import { TEST_EPOCH } from "../testing/rows.ts";
import { createEngine } from "./engine.ts";
import type { EngineOptions } from "./options.ts";
import {
  MINUTE,
  harness,
  judgmentSchema,
  notify,
  seed,
  testOutput,
  testPlatform,
  testSource,
} from "./harness.ts";
import type { Facts, Harness, Judgment, TestOutput, TestSource } from "./harness.ts";

function oneRoute(source: TestSource, news: TestOutput): Harness {
  return harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: source.id, to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
}

test("on a site mounted under a path, the detail link and an action's paths are under it", async () => {
  const source = testSource("alpha")
    .publish("a1", { origin: { name: "Alpha", icon: "/assets/icons/alpha.png" } })
    .answer("a1", "llm");
  const news = testOutput("discord");
  const h = harness({
    siteOrigin: "https://example.org/news/",
    sources: [source],
    outputs: { news },
    routes: [{ from: source.id, to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  h.llm.answer("fast", notify(2));
  await h.tick();
  await h.drain();
  const entry = await h.store.getEntry(await entryId("alpha", "a1"));
  assert.ok(entry !== null);
  assert.deepEqual(
    news.received.map((one) => one.detailUrl),
    [`https://example.org/news/e/${entry.id}`],
  );
  // A source icon is a file the deployment serves at its own root path, outside the base.
  assert.deepEqual(news.messages[0]?.origin, {
    name: "Alpha",
    iconUrl: "https://example.org/assets/icons/alpha.png",
  });
  const ctx = h.engine.actionContext("alpha", null);
  assert.equal(ctx.siteOrigin, "https://example.org");
  assert.equal(ctx.sitePath("/s/alpha/"), "/news/s/alpha/");
});

// Every row the engine writes for an entry, to compare before and after a replay.
async function footprint(h: Harness, entry: string): Promise<unknown> {
  const row = await h.store.getEntry(entry);
  return {
    entry: row,
    reading:
      row === null || row.readingId === null ? null : await h.store.getReading(row.readingId),
    verdicts: await h.store.listVerdicts(entry),
    deliveries: await h.store.listDeliveries(entry),
  };
}

test("one entry goes from poll to read to delivery, and replaying every job is free", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", "llm");
  const news = testOutput("discord");
  const h = oneRoute(source, news);
  h.llm.answer("fast", notify(2), {
    model: "scripted/fast",
    usage: { inputTokens: 5, outputTokens: 2 },
  });

  await h.tick();
  await h.drain();

  const entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "listed");
  assert.equal(entry.outcome, "notify");
  assert.equal(entry.tier, 2);
  assert.equal(entry.listedAt, TEST_EPOCH);
  assert.equal(entry.readRevision, 1);
  assert.equal(entry.wakeAt, null);
  assert.equal(entry.attempts, 0);

  const reading = await h.store.getReading(entry.readingId ?? "");
  assert.equal(reading?.model, "scripted/fast");
  assert.deepEqual(reading?.usage, { inputTokens: 5, outputTokens: 2 });
  assert.equal(reading?.document?.headline, "Title a1 (r1)");

  const verdicts = await h.store.listVerdicts(entry.id);
  assert.equal(verdicts.length, 1);
  assert.deepEqual(verdicts[0]?.rule, { id: "alpha.rule", version: "r1" });
  assert.equal(verdicts[0]?.readingId, entry.readingId);
  assert.deepEqual(verdicts[0]?.inputs, {
    facts: { n: 1 },
    tags: [],
    publishedAt: TEST_EPOCH - 60 * MINUTE,
    judgment: notify(2),
  });

  assert.deepEqual(news.received, [
    {
      entry: entry.id,
      title: "Title a1",
      tier: 2,
      detailUrl: `https://news.example.com/e/${entry.id}`,
      at: TEST_EPOCH,
    },
  ]);
  assert.deepEqual(news.messages[0]?.origin, { name: "Upstream", iconUrl: null });
  const delivery = await h.store.getDelivery(await deliveryId(entry.id, "news"));
  assert.equal(delivery?.state, "sent");
  assert.equal(delivery?.providerMessageId, "discord-1");
  assert.equal(delivery?.route, "alpha>news");

  const before = await footprint(h, entry.id);
  const jobs: Job[] = h.queue.sent.map((queued) => queued.job);
  assert.deepEqual(new Set(jobs.map((job) => job.kind)), new Set(["poll", "read", "deliver"]));
  for (const job of jobs) assert.equal(await h.handle(job), "done");
  await h.drain();
  assert.deepEqual(await footprint(h, entry.id), before);
  assert.equal(source.polls, 1);
  assert.equal(source.reads.length, 1);
  assert.equal(h.llm.requests.length, 1);
  assert.equal(news.calls.length, 1);
});

test("handle settles jobs naming an unknown source, entry or route, and malformed jobs", async () => {
  const h = oneRoute(testSource("alpha"), testOutput());
  const jobs: unknown[] = [
    { kind: "poll", source: "nobody" },
    { kind: "read", entry: "0".repeat(64) },
    { kind: "deliver", route: "nobody>news" },
    { kind: "nonsense" },
    { kind: "read", entry: "not-a-hash" },
  ];
  for (const job of jobs) await h.engine.handle(job as Job);
  assert.deepEqual(
    h.log.records.filter((record) => record.level !== "debug").map((record) => record.event),
    [
      "engine.poll.unknown_source",
      "engine.read.unknown_entry",
      "engine.deliver.unknown_route",
      "engine.job.invalid",
      "engine.job.invalid",
    ],
  );
  assert.equal(h.queue.sent.length, 0);
});

test("pausing AI leaves entries queued and pushes them back; resuming reads them", async () => {
  const source = testSource("alpha").publish("a1");
  const h = oneRoute(source, testOutput());
  let conversions = 0;
  Object.assign(h.platform, {
    pdfText: async () => {
      conversions++;
      return "PDF text";
    },
  });
  const read = source.read.bind(source);
  Object.assign(source, {
    read: async (ctx: ReadContext, entry: Parameters<TestSource["read"]>[1]) => {
      assert.equal(await ctx.pdfText?.(new Uint8Array(), 10_000), "PDF text");
      return read(ctx, entry);
    },
  });
  h.platform.paused.ai = true;
  await h.tick();
  await h.drain();
  let entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "queued");
  assert.equal(entry.wakeAt, TEST_EPOCH + 10 * MINUTE);
  assert.equal(source.reads.length, 0);
  assert.equal(conversions, 0);

  await h.minutes(15);
  entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "queued");
  assert.equal(entry.wakeAt, TEST_EPOCH + 20 * MINUTE);
  assert.equal(source.reads.length, 0);

  h.platform.paused.ai = false;
  await h.minutes(5);
  assert.equal(source.reads.length, 1);
  assert.equal(conversions, 1);
  assert.equal((await h.entry("alpha", "a1")).status, "listed");
});

test("a pause that begins in a read prevents the PDF port from invoking AI", async () => {
  const source = testSource("alpha").publish("a1");
  const h = oneRoute(source, testOutput());
  let conversions = 0;
  Object.assign(h.platform, {
    pdfText: async () => {
      conversions++;
      return null;
    },
  });
  const read = source.read.bind(source);
  Object.assign(source, {
    read: async (ctx: ReadContext, entry: Parameters<TestSource["read"]>[1]) => {
      h.platform.paused.ai = true;
      await ctx.pdfText?.(new Uint8Array(), 10_000);
      return read(ctx, entry);
    },
  });
  await h.tick();
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  assert.deepEqual([entry.status, entry.attempts, conversions], ["queued", 0, 0]);
  assert.deepEqual(await h.store.listOpenIncidents(), []);
});

test("only reads receive the platform's PDF port, not polls", async () => {
  const source = testSource("alpha");
  const h = oneRoute(source, testOutput());
  Object.assign(h.platform, { pdfText: async () => "PDF text" });
  let pollHasPdf = true;
  Object.assign(source, {
    poll: async (ctx: PollContext<Facts>) => {
      pollHasPdf = "pdfText" in ctx;
      await ctx.entries.propose(seed("a1"));
    },
  });
  await h.tick();
  await h.drain();
  assert.equal(pollHasPdf, false);
});

test("while AI is paused the model rejects every call, so a poll can skip it and carry on", async () => {
  const source = testSource("alpha");
  const h = oneRoute(source, testOutput());
  const errors: unknown[] = [];
  Object.assign(source, {
    poll: async (ctx: PollContext<Facts>) => {
      try {
        await ctx.llm.object({ role: "fast", system: "s", prompt: "p", schema: judgmentSchema });
      } catch (error) {
        errors.push(error);
      }
      await ctx.entries.propose(seed("a1"));
    },
  });
  h.platform.paused.ai = true;
  await h.tick();
  await h.drain();
  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof AppError);
  assert.equal(errors[0].code, "ai_paused");
  assert.equal(errors[0].kind, "retryable");
  assert.equal(h.llm.requests.length, 0);
  assert.equal((await h.entry("alpha", "a1")).status, "queued");
  assert.equal((await h.store.getSchedule("alpha"))?.consecutiveFailures, 0);
  assert.deepEqual(await h.store.listOpenIncidents(), []);
});

test("a read the AI pause interrupts goes back without using an attempt or opening an incident", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", "llm");
  const h = oneRoute(source, testOutput());
  const read = source.read.bind(source);
  Object.assign(source, {
    read: (ctx: ReadContext, entry: Parameters<TestSource["read"]>[1]) => {
      h.platform.paused.ai = true;
      return read(ctx, entry);
    },
  });
  await h.tick();
  await h.drain();
  const held = await h.entry("alpha", "a1");
  assert.deepEqual(
    [held.status, held.attempts, held.wakeAt],
    ["queued", 0, TEST_EPOCH + 10 * MINUTE],
  );
  assert.equal(h.llm.requests.length, 0);
  assert.deepEqual(await h.store.listOpenIncidents(), []);

  Object.assign(source, { read });
  h.platform.paused.ai = false;
  h.llm.answer("fast", notify(1));
  await h.minutes(10);
  const listed = await h.entry("alpha", "a1");
  assert.equal(listed.status, "listed");
  assert.equal(h.llm.requests.length, 1);
});

test("a poll that lets the pause's error escape fails like any other poll", async () => {
  const source = testSource("alpha");
  const h = oneRoute(source, testOutput());
  Object.assign(source, {
    poll: async (ctx: PollContext<Facts>) => {
      await ctx.llm.object({ role: "fast", system: "s", prompt: "p", schema: judgmentSchema });
    },
  });
  h.platform.paused.ai = true;
  await h.tick();
  await h.drain();
  assert.equal((await h.store.getSchedule("alpha"))?.consecutiveFailures, 1);
  assert.deepEqual(
    (await h.store.listOpenIncidents()).map((incident) => incident.lastErrorCode),
    ["ai_paused"],
  );
});

test("pausing notifications holds deliveries; resuming sends them", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", notify(3));
  const news = testOutput();
  const h = oneRoute(source, news);
  h.platform.paused.notifications = true;
  await h.tick();
  await h.drain();
  await h.minutes(3);
  const entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "listed");
  assert.equal(news.calls.length, 0);
  assert.equal((await h.store.listDeliveries(entry.id))[0]?.state, "pending");

  h.platform.paused.notifications = false;
  await h.minutes(1);
  assert.equal(news.received.length, 1);
  assert.equal((await h.store.listDeliveries(entry.id))[0]?.state, "sent");
});

function deployment(overrides: Partial<Deployment> = {}): Deployment {
  return {
    locale: testLocale(),
    siteOrigin: "https://news.example.com",
    timeZone: "Asia/Tokyo",
    llm: () => scriptedLlm(),
    sources: [testSource("alpha"), testSource("beta")],
    outputs: { news: testOutput(), alerts: testOutput() },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
    ...overrides,
  };
}

function withoutPoll(source: TestSource): Source<Facts, Judgment> {
  return {
    id: source.id,
    pollEveryMinutes: source.pollEveryMinutes,
    facts: source.facts,
    judgment: source.judgment,
    rule: source.rule,
    title: source.title,
    read: (ctx, entry) => source.read(ctx, entry),
    decide: (input) => source.decide(input),
  };
}

function rejects(given: Deployment, message: RegExp, options: EngineOptions = {}): void {
  assert.throws(
    () => createEngine(given, testPlatform(), options),
    (error: unknown) =>
      isAppError(error) && error.code === "invalid_config" && message.test(error.message),
    message.source,
  );
}

test("createEngine names what is wrong with a deployment", () => {
  const route = { from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 } as const;
  const maintainer: Output = testOutput("maintainer");
  rejects(
    deployment({ sources: [testSource("alpha"), testSource("alpha")] }),
    /Two sources share the id "alpha"/u,
  );
  rejects(
    deployment({ routes: [{ ...route, from: "gamma" }] }),
    /route gamma>news names an unknown source/u,
  );
  rejects(
    deployment({ routes: [{ ...route, to: "slack" }] }),
    /route alpha>slack names an unknown output/u,
  );
  rejects(
    deployment({ routes: [route, { ...route, minTier: 3 }] }),
    /Two routes share the id alpha>news/u,
  );
  rejects(deployment({ routes: [{ ...route, expiresAfterHours: 0 }] }), /route alpha>news/u);
  rejects(deployment({ siteOrigin: "news.example.com" }), /siteOrigin/u);
  rejects(deployment({ timeZone: "Mars/Base" }), /time zone "Mars\/Base"/u);
  rejects(deployment({ outputs: { News: testOutput() }, routes: [] }), /output key "News"/u);
  rejects(deployment({ sources: [testSource("Alpha")], routes: [] }), /source id "Alpha"/u);
  rejects(
    deployment({ sources: [withoutPoll(testSource("alpha"))] }),
    /poll interval but no poll/u,
  );
  rejects(
    deployment({ sources: [testSource("alpha", { pollEveryMinutes: 0 })] }),
    /not a positive number/u,
  );
  rejects(
    deployment({ maintainer: { id: "x", send: (message, ctx) => maintainer.send(message, ctx) } }),
    /cannot send notices/u,
  );
  const news = testOutput();
  rejects(deployment({ outputs: { news }, maintainer: news }), /also a news output/u);
  rejects(deployment(), /readAttempts/u, { readAttempts: 0 });
  rejects(deployment(), /sendBackoffMs/u, { sendBackoffMs: [] });

  assert.doesNotThrow(() => createEngine(deployment({ maintainer }), testPlatform()));
  assert.doesNotThrow(() =>
    createEngine(
      deployment({ sources: [testSource("alpha", { pollEveryMinutes: null })] }),
      testPlatform(),
    ),
  );
});

test("createEngine builds the model client once, from the platform's parts and its logger", () => {
  const platform = testPlatform();
  const calls: unknown[] = [];
  createEngine(
    deployment({
      llm: (deps) => {
        calls.push(deps);
        return scriptedLlm();
      },
    }),
    platform,
  );
  assert.equal(calls.length, 1);
  const deps = calls[0] as Record<string, unknown>;
  assert.equal(deps["secrets"], platform.secrets);
  assert.equal(deps["fetch"], platform.fetch);
  assert.equal(deps["clock"], platform.clock);
  assert.equal(typeof (deps["log"] as { info?: unknown }).info, "function");
});

test("the same job handled many times at once polls, reads and sends once", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", notify(2));
  const news = testOutput();
  const h = oneRoute(source, news);
  const all = async (job: Job | undefined, times: number): Promise<void> => {
    assert.ok(job !== undefined);
    const results = await Promise.all(Array.from({ length: times }, () => h.handle(job)));
    assert.deepEqual(new Set(results), new Set(["done"]));
  };
  await h.tick();
  await all(
    h.lose().find((job) => job.kind === "poll"),
    6,
  );
  const reads = h.lose().filter((job) => job.kind === "read");
  assert.equal(reads.length, 1);
  await all(reads[0], 8);
  await all(
    h.lose().find((job) => job.kind === "deliver"),
    8,
  );
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  assert.equal(source.reads.length, 1);
  assert.equal((await h.store.listVerdicts(entry.id)).length, 1);
  assert.equal(news.calls.length, 1);
  assert.equal((await h.store.listDeliveries(entry.id))[0]?.state, "sent");
});
