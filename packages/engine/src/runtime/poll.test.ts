import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { entryId } from "../ids.ts";
import type { PollContext } from "../source.ts";
import { TEST_EPOCH } from "../testing/rows.ts";
import { HOUR, MINUTE, harness, notify, seed, testOutput, testSource } from "./harness.ts";
import type { Facts, Harness, TestSource } from "./harness.ts";

function single(source: TestSource): Harness {
  return harness({
    sources: [source],
    outputs: { news: testOutput() },
    routes: [{ from: source.id, to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
}

// Runs one poll of `source` with `body` as its poll, at its next poll time, through the claim.
async function pollWith(
  h: Harness,
  source: TestSource,
  body: (ctx: PollContext<Facts>) => Promise<void>,
): Promise<void> {
  const schedule = await h.store.getSchedule(source.id);
  h.clock.set(Math.max(h.clock.now(), schedule?.nextPollAt ?? 0));
  const original = source.poll?.bind(source);
  Object.assign(source, { poll: body });
  try {
    await h.tick();
    await h.handle({ kind: "poll", source: source.id });
  } finally {
    Object.assign(source, { poll: original });
  }
}

function kinds(jobs: readonly { readonly kind: string }[]): string[] {
  return jobs.map((job) => job.kind).toSorted();
}

test("propose inserts a queued entry with the first-read grace and enqueues its read", async () => {
  const source = testSource("alpha").publish("a1", { tags: ["x"], facts: { n: 7 } });
  const h = single(source);
  await h.tick();
  assert.deepEqual(kinds(h.lose()), ["deliver", "poll"]);
  await h.handle({ kind: "poll", source: "alpha" });
  const entry = await h.entry("alpha", "a1");
  assert.deepEqual(
    {
      status: entry.status,
      revision: entry.revision,
      readRevision: entry.readRevision,
      wakeAt: entry.wakeAt,
      firstSeenAt: entry.firstSeenAt,
      facts: entry.facts,
      tags: entry.tags,
      listedAt: entry.listedAt,
    },
    {
      status: "queued",
      revision: 1,
      readRevision: 0,
      wakeAt: TEST_EPOCH + 2 * MINUTE,
      firstSeenAt: TEST_EPOCH,
      facts: { n: 7 },
      tags: ["x"],
      listedAt: null,
    },
  );
  assert.deepEqual(h.lose(), [{ kind: "read", entry: entry.id }]);
});

test("proposing a known key returns the stored entry unchanged and enqueues nothing", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", notify(2));
  const h = single(source);
  await h.tick();
  await h.drain();
  const stored = await h.entry("alpha", "a1");
  const results: unknown[] = [];
  await pollWith(h, source, async (ctx) => {
    results.push(await ctx.entries.propose(seed("a1", { title: "Changed", facts: { n: 9 } })));
    results.push(await ctx.entries.get("a1"));
    results.push(await ctx.entries.get("missing"));
  });
  assert.deepEqual(results, [{ created: false, entry: stored }, stored, null]);
  assert.deepEqual(await h.entry("alpha", "a1"), stored);
  assert.deepEqual(kinds(h.lose()), ["deliver", "poll"]);
});

test("facts or a seed the source's schemas reject fail the poll, not the job", async () => {
  const source = testSource("alpha");
  const h = single(source);
  const errors: unknown[] = [];
  await pollWith(h, source, async (ctx) => {
    for (const bad of [
      seed("a1", { facts: { n: 1.5 } }),
      seed("a2", { url: "ftp://example.com/a2" }),
      seed("", {}),
      seed("a3", { origin: { name: "Bad", icon: "https://example.com/i.svg" } }),
      seed("a4", { figure: "a figure far too long" }),
    ]) {
      await ctx.entries.propose(bad).catch((error: unknown) => errors.push(error));
    }
  });
  assert.equal(errors.length, 5);
  for (const error of errors) assert.equal((error as AppError).code, "invalid_data");
  assert.equal(
    (await h.store.listDueEntries({ source: "alpha", now: Infinity, limit: 10 })).length,
    0,
  );
});

test("revise queues a listed entry without unlisting it and without enqueueing a read", async () => {
  const source = testSource("alpha").publish("a1");
  const h = single(source);
  await h.tick();
  await h.drain();
  const listed = await h.entry("alpha", "a1");
  assert.equal(listed.status, "listed");

  let accepted: boolean | undefined;
  await pollWith(h, source, async (ctx) => {
    accepted = await ctx.entries.revise("a1", {
      facts: { n: 2 },
      title: "New title",
      reason: "edited",
    });
  });
  assert.equal(accepted, true);
  const revised = await h.entry("alpha", "a1");
  assert.deepEqual(revised, {
    ...listed,
    facts: { n: 2 },
    title: "New title",
    revision: 2,
    status: "queued",
    wakeAt: TEST_EPOCH + 5 * MINUTE,
    updatedAt: TEST_EPOCH + 5 * MINUTE,
    version: listed.version + 1,
  });
  assert.equal(
    h.queue.pending().some((queued) => queued.job.kind === "read"),
    false,
  );
  assert.equal((await h.store.listTimeline({ limit: 10 })).entries[0]?.id, listed.id);
});

test("revise may change the figure and the origin", async () => {
  const source = testSource("alpha").publish("a1", { figure: "1.0" });
  const h = single(source);
  await h.tick();
  await h.drain();
  const origin = { name: "Renamed", icon: "/assets/icons/renamed.svg" };
  await pollWith(h, source, async (ctx) => {
    await ctx.entries.revise("a1", { figure: "1.1", origin, reason: "renamed" });
  });
  const revised = await h.entry("alpha", "a1");
  assert.equal(revised.figure, "1.1");
  assert.deepEqual(revised.origin, origin);
  assert.equal(revised.revision, 2);
});

test("pulse sets the pulse alone, even mid-read, and ignores an unknown key", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", "hang");
  const h = single(source);
  await h.tick();
  await h.drain();
  const reading = await h.entry("alpha", "a1");
  assert.equal(reading.status, "reading");
  const pulse = { values: [10, 22.5, 40], at: TEST_EPOCH + 4 * MINUTE };
  const errors: unknown[] = [];
  await pollWith(h, source, async (ctx) => {
    await ctx.entries.pulse("a1", pulse);
    await ctx.entries.pulse("missing", pulse);
    await ctx.entries
      .pulse("a1", { values: [101], at: TEST_EPOCH })
      .catch((error: unknown) => errors.push((error as AppError).code));
  });
  assert.deepEqual(errors, ["invalid_data"]);
  assert.deepEqual(await h.entry("alpha", "a1"), { ...reading, pulse });
  assert.equal(await h.store.getEntry(await entryId("alpha", "missing")), null);
});

test("revise refuses an entry being read, an unknown key and facts that do not parse", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", "hang");
  const h = single(source);
  await h.tick();
  assert.equal(await h.drain(), 3);
  assert.equal((await h.entry("alpha", "a1")).status, "reading");

  const outcomes: unknown[] = [];
  await pollWith(h, source, async (ctx) => {
    outcomes.push(await ctx.entries.revise("a1", { facts: { n: 2 }, reason: "busy" }));
    await ctx.entries.revise("missing", { reason: "none" }).catch((error: unknown) => {
      outcomes.push((error as AppError).code);
    });
    await ctx.entries.revise("a1", { facts: { n: 0.5 }, reason: "bad" }).catch((error: unknown) => {
      outcomes.push((error as AppError).code);
    });
  });
  assert.deepEqual(outcomes, [false, "not_found", "invalid_data"]);
  assert.equal((await h.entry("alpha", "a1")).revision, 1);
});

test("revise gives a failed entry a fresh set of read attempts", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", new AppError("internal", "bug"));
  const h = single(source);
  await h.tick();
  await h.drain();
  const failed = await h.entry("alpha", "a1");
  assert.equal(failed.status, "failed");
  assert.equal(failed.attempts, 1);

  source.answer("a1", notify(1));
  source.revisions.push({ key: "a1", change: { facts: { n: 3 }, reason: "retry" } });
  // The revision lands with the poll at minute 5; the tick after it releases the read.
  await h.minutes(6);
  const revised = await h.entry("alpha", "a1");
  assert.equal(revised.status, "listed");
  assert.equal(revised.revision, 2);
  assert.deepEqual(source.revised, [true]);
});

test("a revision that loses its compare-and-set twice reports false", async () => {
  const source = testSource("alpha").publish("a1");
  const h = single(source);
  await h.tick();
  await h.drain();
  const store = h.store;
  const original = store.updateEntry.bind(store);
  let calls = 0;
  Object.assign(store, {
    updateEntry: async () => {
      calls += 1;
      return false;
    },
  });
  let accepted: boolean | undefined;
  try {
    await pollWith(h, source, async (ctx) => {
      accepted = await ctx.entries.revise("a1", { facts: { n: 2 }, reason: "race" });
    });
  } finally {
    Object.assign(store, { updateEntry: original });
  }
  assert.equal(accepted, false);
  assert.equal(calls, 2);
});

test("a failing poll backs off, doubling up to an hour, and a success resets it", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 5 });
  source.pollError = new AppError("upstream_unavailable", "down");
  const h = single(source);
  const nextPolls: number[] = [];
  for (let poll = 0; poll < 6; poll += 1) {
    await h.tick();
    await h.drain();
    const schedule = await h.store.getSchedule("alpha");
    nextPolls.push(((schedule?.nextPollAt ?? 0) - h.clock.now()) / MINUTE);
    h.clock.set(schedule?.nextPollAt ?? 0);
  }
  assert.deepEqual(nextPolls, [10, 20, 40, 60, 60, 60]);
  assert.equal((await h.store.getSchedule("alpha"))?.consecutiveFailures, 6);

  source.pollError = null;
  const started = h.clock.now();
  await h.tick();
  await h.drain();
  assert.deepEqual(await h.store.getSchedule("alpha"), {
    source: "alpha",
    nextPollAt: started + 5 * MINUTE,
    claimedUntil: null,
    lastPolledAt: started,
    consecutiveFailures: 0,
  });
  assert.equal(source.polls, 7);
});

test("a slow source never backs off sooner than its interval", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 120 });
  source.pollError = new AppError("timeout", "slow");
  const h = single(source);
  await h.tick();
  await h.drain();
  assert.equal((await h.store.getSchedule("alpha"))?.nextPollAt, TEST_EPOCH + 2 * HOUR);
});

test("a poll's deadline is the end of its claim, however long its message waited", async () => {
  const source = testSource("alpha");
  const h = single(source);
  await h.tick();
  h.clock.advance(2 * MINUTE);
  const deadlines: number[] = [];
  const original = source.poll?.bind(source);
  Object.assign(source, {
    poll: async (ctx: PollContext<Facts>) => {
      deadlines.push(ctx.deadline);
    },
  });
  try {
    await h.handle({ kind: "poll", source: "alpha" });
  } finally {
    Object.assign(source, { poll: original });
  }
  assert.deepEqual(deadlines, [TEST_EPOCH + 5 * MINUTE]);
});

test("a poll message without a held claim polls nothing", async () => {
  const source = testSource("alpha").publish("a1");
  const h = single(source);
  await h.handle({ kind: "poll", source: "alpha" });
  assert.equal(source.polls, 0);
  await h.tick();
  await h.drain();
  assert.equal(source.polls, 1);
  await h.handle({ kind: "poll", source: "alpha" });
  assert.equal(source.polls, 1);
  assert.ok(h.log.records.some((record) => record.event === "engine.poll.not_claimed"));
});

test("a source without a poll interval is never polled", async () => {
  const source = testSource("alpha", { pollEveryMinutes: null }).publish("a1");
  const h = single(source);
  await h.minutes(30);
  assert.equal(source.polls, 0);
  assert.equal(await h.store.getSchedule("alpha"), null);
  await h.handle({ kind: "poll", source: "alpha" });
  assert.equal(source.polls, 0);
});
