import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { deliveryId } from "../ids.ts";
import type { Route } from "../output.ts";
import type { Entry } from "../records.ts";
import { TEST_EPOCH } from "../testing/rows.ts";
import { createEngine } from "./engine.ts";
import { MINUTE, discard, harness, notify, testOutput, testSource, timeline } from "./harness.ts";
import type { Harness, TestOutput, TestSource } from "./harness.ts";
import { NOTHING_RULE } from "./read.ts";

function single(source: TestSource, routes?: readonly Route[], news = testOutput()): Harness {
  return harness({
    sources: [source],
    outputs: { news, alerts: testOutput() },
    routes: routes ?? [{ from: source.id, to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
}

// Revises `key` on the source's next poll and lets the tick after it release the re-read.
async function revise(h: Harness, source: TestSource, key: string, n: number): Promise<void> {
  source.revisions.push({ key, change: { facts: { n }, reason: `n=${n}` } });
  const schedule = await h.store.getSchedule(source.id);
  const wait = Math.max(0, (schedule?.nextPollAt ?? 0) - h.clock.now());
  await h.minutes(Math.ceil(wait / MINUTE) + 1);
}

async function timelineIds(h: Harness): Promise<string[]> {
  return (await h.store.listTimeline({ limit: 50 })).entries.map((entry) => entry.id);
}

test("a revised entry is read again without a second notification and its document is replaced", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", notify(2), "hang");
  const news = testOutput();
  const h = single(source, undefined, news);
  await h.tick();
  await h.drain();
  const first = await h.entry("alpha", "a1");
  assert.equal(news.received.length, 1);

  // The re-read hangs, so the entry is seen mid-read: still on the timeline, revise refused.
  await revise(h, source, "a1", 2);
  const reading = await h.entry("alpha", "a1");
  assert.equal(reading.status, "reading");
  assert.equal(reading.revision, 2);
  assert.deepEqual(await timelineIds(h), [first.id]);
  source.revisions.push({ key: "a1", change: { facts: { n: 3 }, reason: "while reading" } });
  await h.minutes(5);
  assert.deepEqual(source.revised, [true, false]);

  // The lease expires and the read is tried again; this time it completes.
  source.answer("a1", notify(2));
  await h.minutes(10);
  const reread = await h.entry("alpha", "a1");
  assert.equal(reread.status, "listed");
  assert.equal(reread.readRevision, 2);
  assert.notEqual(reread.readingId, first.readingId);
  assert.equal(reread.listedAt, first.listedAt);
  const document = (await h.store.getReading(reread.readingId ?? ""))?.document;
  assert.equal(document?.summary, "Summary of a1 at revision 2.");
  assert.deepEqual(await timelineIds(h), [first.id]);
  assert.equal(news.calls.length, 1);
  assert.deepEqual(
    source.reads.map((read) => read.revision),
    [1, 2, 2],
  );
});

test("a timeline entry promoted to notify plans its deliveries", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", timeline, notify(1));
  const news = testOutput();
  const h = single(source, undefined, news);
  await h.tick();
  await h.drain();
  const listed = await h.entry("alpha", "a1");
  assert.equal(listed.outcome, "timeline");
  assert.deepEqual(await h.store.listDeliveries(listed.id), []);

  await revise(h, source, "a1", 2);
  const promoted = await h.entry("alpha", "a1");
  assert.equal(promoted.outcome, "notify");
  assert.equal(promoted.tier, 1);
  assert.equal(news.received.length, 1);
});

test("a higher tier revives a skipped delivery, and a skipped one records why", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", notify(1), notify(3));
  const news = testOutput();
  const h = single(source, [{ from: "alpha", to: "news", minTier: 2, expiresAfterHours: 6 }], news);
  await h.tick();
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  const id = await deliveryId(entry.id, "news");
  const skipped = await h.store.getDelivery(id);
  assert.equal(skipped?.state, "skipped");
  assert.equal(skipped?.skippedReason, "below_tier");
  assert.equal(news.calls.length, 0);

  await revise(h, source, "a1", 2);
  assert.equal((await h.entry("alpha", "a1")).tier, 3);
  const sent = await h.store.getDelivery(id);
  assert.equal(sent?.state, "sent");
  assert.equal(sent?.tier, 3);
  assert.equal(news.received.length, 1);
});

test("nothing ever demotes an entry: lower verdicts keep its outcome and tier", async () => {
  const source = testSource("alpha")
    .publish("a1")
    .answer("a1", notify(3), notify(1), timeline, discard, "nothing");
  const news = testOutput();
  const h = single(source, undefined, news);
  await h.tick();
  await h.drain();
  for (let n = 2; n <= 5; n += 1) {
    await revise(h, source, "a1", n);
    const entry = await h.entry("alpha", "a1");
    assert.equal(entry.status, "listed", `revision ${n}`);
    assert.equal(entry.outcome, "notify", `revision ${n}`);
    assert.equal(entry.tier, 3, `revision ${n}`);
    assert.equal(entry.readRevision, n, `revision ${n}`);
  }
  const entry = await h.entry("alpha", "a1");
  const verdicts = await h.store.listVerdicts(entry.id);
  assert.deepEqual(
    verdicts.map((verdict) => [verdict.outcome, verdict.tier]),
    [
      ["notify", 3],
      ["notify", 1],
      ["timeline", null],
      ["discard", null],
      ["discard", null],
    ],
  );
  assert.deepEqual(verdicts.at(-1)?.rule, NOTHING_RULE);
  // The last read found nothing, so the entry keeps the document of revision 4.
  const document = (await h.store.getReading(entry.readingId ?? ""))?.document;
  assert.equal(document?.summary, "Summary of a1 at revision 4.");
  assert.equal(news.calls.length, 1);
});

test("a first read that finds nothing discards the entry with an engine verdict", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", "nothing");
  const h = single(source);
  await h.tick();
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "discarded");
  assert.equal(entry.outcome, "discard");
  assert.equal(entry.listedAt, null);
  const reading = await h.store.getReading(entry.readingId ?? "");
  assert.equal(reading?.document, null);
  assert.equal(reading?.nothingReason, "Nothing in a1");
  const [verdict] = await h.store.listVerdicts(entry.id);
  assert.deepEqual(
    {
      rule: verdict?.rule,
      inputs: verdict?.inputs,
      outcome: verdict?.outcome,
      reasons: verdict?.reasons,
    },
    {
      rule: NOTHING_RULE,
      inputs: { reason: "Nothing in a1" },
      outcome: "discard",
      reasons: ["read.nothing"],
    },
  );
  assert.deepEqual(await timelineIds(h), []);
});

test("a discarded entry promoted by a later read joins the timeline", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", discard, timeline);
  const h = single(source);
  await h.tick();
  await h.drain();
  assert.equal((await h.entry("alpha", "a1")).status, "discarded");
  await revise(h, source, "a1", 2);
  const entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "listed");
  assert.equal(entry.outcome, "timeline");
  assert.notEqual(entry.listedAt, null);
});

test("retryable read failures back off and end as failed after the read attempts", async () => {
  const source = testSource("alpha")
    .publish("a1")
    .answer("a1", new AppError("rate_limited", "slow down"));
  const h = single(source);
  await h.tick();
  await h.drain();
  const wakes: (number | null)[] = [];
  let entry = await h.entry("alpha", "a1");
  wakes.push(entry.wakeAt === null ? null : entry.wakeAt - TEST_EPOCH);
  for (let minute = 0; minute < 60 && entry.status !== "failed"; minute += 1) {
    const before = entry.attempts;
    await h.minutes(1);
    entry = await h.entry("alpha", "a1");
    if (entry.attempts !== before && entry.wakeAt !== null)
      wakes.push(entry.wakeAt - h.clock.now());
  }
  assert.equal(entry.status, "failed");
  assert.equal(entry.attempts, 4);
  assert.equal(entry.wakeAt, null);
  assert.equal(source.reads.length, 4);
  assert.deepEqual(wakes, [30_000, 2 * MINUTE, 10 * MINUTE]);
  const incidents = await h.store.listOpenIncidents();
  assert.deepEqual(
    incidents.map((incident) => [
      incident.subject,
      incident.stage,
      incident.failures,
      incident.lastErrorCode,
    ]),
    [["alpha", "read", 4, "rate_limited"]],
  );
});

test("a failed re-read keeps a listed entry and its document; a success clears the incident", async () => {
  const source = testSource("alpha")
    .publish("a1")
    .answer("a1", timeline, new AppError("upstream_rejected", "no"), timeline);
  const h = single(source);
  await h.tick();
  await h.drain();
  const listed = await h.entry("alpha", "a1");
  await revise(h, source, "a1", 2);
  const kept = await h.entry("alpha", "a1");
  assert.equal(kept.status, "listed");
  assert.equal(kept.readingId, listed.readingId);
  assert.equal(kept.readRevision, 1);
  assert.equal(kept.revision, 2);
  assert.equal((await h.store.listOpenIncidents()).length, 1);

  await revise(h, source, "a1", 3);
  assert.equal((await h.entry("alpha", "a1")).readRevision, 3);
  assert.deepEqual(await h.store.listOpenIncidents(), []);
});

test("stored facts that no longer parse fail the read permanently", async () => {
  const source = testSource("alpha").publish("a1");
  const h = single(source);
  await h.tick();
  const [poll] = h.lose().filter((job) => job.kind === "poll");
  assert.ok(poll !== undefined);
  await h.handle(poll);
  const entry = await h.entry("alpha", "a1");
  const corrupt: Entry = { ...entry, facts: { n: "one" }, version: entry.version + 1 };
  assert.equal(await h.store.updateEntry(corrupt), true);
  await h.drain();
  assert.equal((await h.entry("alpha", "a1")).status, "failed");
  assert.equal(source.reads.length, 0);
  assert.equal((await h.store.listOpenIncidents())[0]?.lastErrorCode, "invalid_data");
});

test("a source's read output that breaks the contract is a permanent failure", async () => {
  const source = testSource("alpha").publish("a1");
  const original = source.read.bind(source);
  Object.assign(source, {
    read: async (...args: Parameters<TestSource["read"]>) => ({
      ...(await original(...args)),
      judgment: { verdict: "maybe" },
    }),
  });
  const h = single(source);
  await h.tick();
  await h.drain();
  assert.equal((await h.entry("alpha", "a1")).status, "failed");
});

test("a lost first-read message is released by the tick after the grace", async () => {
  const source = testSource("alpha").publish("a1");
  const h = single(source);
  await h.tick();
  const [poll] = h.lose().filter((job) => job.kind === "poll");
  assert.ok(poll !== undefined);
  await h.handle(poll);
  assert.deepEqual(
    h.lose().map((job) => job.kind),
    ["read"],
  );
  await h.minutes(1);
  assert.equal(source.reads.length, 0);
  await h.minutes(1);
  assert.equal(source.reads.length, 1);
  assert.equal((await h.entry("alpha", "a1")).status, "listed");
});

test("a dead reader's lease expires and the entry is read again; attempts are bounded", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", "hang");
  const h = single(source);
  await h.tick();
  await h.drain();
  assert.equal((await h.entry("alpha", "a1")).status, "reading");
  await h.minutes(9);
  assert.equal(source.reads.length, 1);
  await h.minutes(1);
  assert.equal(source.reads.length, 2);

  await h.minutes(60);
  const entry = await h.entry("alpha", "a1");
  assert.equal(entry.status, "failed");
  assert.equal(entry.attempts, 5);
  assert.equal(source.reads.length, 4);
  assert.equal((await h.store.listOpenIncidents())[0]?.lastErrorCode, "timeout");
});

test("the tick releases at most the per-tick cap of due reads per source", async () => {
  const busy = testSource("busy");
  const quiet = testSource("quiet");
  for (let i = 0; i < 25; i += 1) busy.publish(`b${i}`);
  quiet.publish("q1");
  const h = harness(
    {
      sources: [busy, quiet],
      outputs: { news: testOutput() },
      routes: [],
    },
    { dueReadsPerTick: 10 },
  );
  await h.tick();
  // Every first-read message is lost, so only the tick can release the reads.
  for (const job of h.lose()) {
    if (job.kind === "poll") await h.handle(job);
  }
  h.lose();
  h.clock.advance(2 * MINUTE);
  await h.tick();
  const released = h.lose().filter((job) => job.kind === "read");
  const quietEntry = await h.entry("quiet", "q1");
  assert.equal(released.length, 11);
  assert.ok(released.some((job) => job.kind === "read" && job.entry === quietEntry.id));
});

// A listed notify entry read at TEST_EPOCH, then a route to `alerts` added and the read job
// handled again `after` later, as a replay or a stray message would.
async function replayWithNewRoute(after: number): Promise<TestOutput> {
  const source = testSource("alpha", { pollEveryMinutes: 60 })
    .publish("a1")
    .answer("a1", notify(2));
  const alerts = testOutput("alerts");
  const h = harness({
    sources: [source],
    outputs: { news: testOutput("news"), alerts },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  assert.equal(entry.updatedAt, TEST_EPOCH);
  const widened = createEngine(
    {
      ...h.deployment,
      routes: [
        ...h.deployment.routes,
        { from: "alpha", to: "alerts", minTier: 1, expiresAfterHours: 6 },
      ],
    },
    h.platform,
    { log: h.log },
  );
  h.clock.advance(after);
  await widened.handle({ kind: "read", entry: entry.id });
  for (const job of h.queue.takeDue(h.clock.now())) await widened.handle(job);
  assert.equal(source.reads.length, 1);
  return alerts;
}

test("a read job finding its entry listed re-plans it only within the read lease", async () => {
  assert.equal((await replayWithNewRoute(10 * MINUTE - 1)).received.length, 1);
  assert.equal((await replayWithNewRoute(10 * MINUTE)).received.length, 0);
  assert.equal((await replayWithNewRoute(3 * 24 * 60 * MINUTE)).received.length, 0);
});

test("a source's read logs name the entry, the source and the attempt", async () => {
  const source = testSource("alpha").publish("a1");
  const h = single(source);
  await h.tick();
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  const record = h.log.records.find((one) => one.event === "test.read");
  assert.deepEqual(record?.fields, {
    job: "read",
    entry: entry.id,
    source: "alpha",
    attempt: 1,
    key: "a1",
  });
});
