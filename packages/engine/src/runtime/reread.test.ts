import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { deliveryId, entryId } from "../ids.ts";
import type { Route } from "../output.ts";
import type { Delivery, Entry } from "../records.ts";
import type { EngineStore } from "../store.ts";
import {
  HOUR,
  MINUTE,
  discard,
  harness,
  notify,
  testOutput,
  testSource,
  timeline,
} from "./harness.ts";
import type { Answer, Harness, TestOutput, TestSource } from "./harness.ts";
import { NOTHING_RULE } from "./read.ts";
import { requestReread } from "./reread.ts";
import type { RereadOptions } from "./reread.ts";

interface Setup {
  readonly h: Harness;
  readonly source: TestSource;
  readonly news: TestOutput;
}

// One polling source on one route to `news`, from tier 1, whose deadline is `deadlineHours` after
// the entry was first seen.
function setup(
  options: {
    readonly news?: TestOutput;
    readonly minTier?: 1 | 2 | 3;
    readonly deadlineHours?: number;
  } = {},
): Setup {
  const source = testSource("alpha");
  const news = options.news ?? testOutput("news");
  const route: Route = {
    from: "alpha",
    to: "news",
    minTier: options.minTier ?? 1,
    expiresAfterHours: 48,
    ...(options.deadlineHours === undefined
      ? {}
      : {
          deadline: (entry: Entry) => entry.firstSeenAt + (options.deadlineHours ?? 0) * HOUR,
        }),
  };
  const h = harness({ sources: [source], outputs: { news }, routes: [route] });
  return { h, source, news };
}

// Publishes `key`, lets its first read answer `first`, and settles whatever it delivers.
async function first(s: Setup, key: string, answer: Answer): Promise<Entry> {
  s.source.publish(key).answer(key, answer);
  await s.h.tick();
  await s.h.drain();
  for (let minute = 0; minute < 10; minute += 1) {
    const found = await s.h.store.getEntry(await entryId("alpha", key));
    if (found !== null && found.status !== "queued" && found.status !== "reading") return found;
    await s.h.minutes(1);
  }
  throw new Error(`The first read of ${key} never settled`);
}

const AUTO: RereadOptions = { model: null, delivery: "auto" };

// Asks for a re-read of `key` that answers `answer`, and lets the engine carry it out.
async function reread(
  s: Setup,
  key: string,
  answer: Answer,
  options: RereadOptions = AUTO,
): Promise<Entry> {
  const before = await s.h.entry("alpha", key);
  s.source.answer(key, answer);
  const result = await requestReread(s.h.store, before.id, options, s.h.clock.now());
  assert.equal(result.kind, "requested");
  await s.h.minutes(1);
  return s.h.entry("alpha", key);
}

async function delivery(h: Harness, entry: Entry): Promise<Delivery | null> {
  return h.store.getDelivery(await deliveryId(entry.id, "news"));
}

test("a request queues a new revision of a listed, discarded or failed entry, due now", async () => {
  const s = setup();
  const listed = await first(s, "listed", notify(2));
  const discarded = await first(s, "discarded", "nothing");
  const failed = await first(s, "failed", new AppError("invalid_data", "bad"));
  assert.deepEqual(
    [listed.status, discarded.status, failed.status],
    ["listed", "discarded", "failed"],
  );
  const at = s.h.clock.now();
  for (const entry of [listed, discarded, failed]) {
    const result = await requestReread(s.h.store, entry.id, AUTO, at);
    assert.equal(result.kind, "requested");
    const stored = await s.h.store.getEntry(entry.id);
    assert.deepEqual(stored, {
      ...entry,
      revision: entry.revision + 1,
      status: "queued",
      attempts: 0,
      wakeAt: at,
      updatedAt: at,
      version: entry.version + 1,
      reread: { model: null, delivery: "auto", requestedAt: at, revision: entry.revision + 1 },
    });
  }
  // The listed entry keeps its page while it waits.
  assert.equal((await s.h.store.listTimeline({ limit: 10 })).entries.length, 1);
});

test("a request leaves an entry being read untouched, and a missing one is reported", async () => {
  const s = setup();
  s.source.publish("a1").answer("a1", "hang");
  await s.h.tick();
  await s.h.drain();
  const reading = await s.h.entry("alpha", "a1");
  assert.equal(reading.status, "reading");
  const result = await requestReread(s.h.store, reading.id, AUTO, s.h.clock.now());
  assert.equal(result.kind, "reading");
  assert.deepEqual(await s.h.entry("alpha", "a1"), reading);
  assert.deepEqual(await requestReread(s.h.store, "0".repeat(64), AUTO, s.h.clock.now()), {
    kind: "missing",
  });
});

test("a request refuses a model name that is not a target's and a mode it does not know", async () => {
  const s = setup();
  const entry = await first(s, "a1", timeline);
  for (const options of [
    { model: "glm", delivery: "auto" },
    { model: null, delivery: "always" },
  ] as const) {
    await assert.rejects(
      requestReread(s.h.store, entry.id, options as unknown as RereadOptions, s.h.clock.now()),
      { code: "invalid_data" },
    );
  }
  assert.deepEqual(await s.h.entry("alpha", "a1"), entry);
});

// A store that lets `between` run once, right after the next read of an entry and before the
// write that follows it: a poll or a reader that lands in between.
function interleaved(store: EngineStore, between: () => Promise<void>): EngineStore {
  let pending: (() => Promise<void>) | null = between;
  return {
    ...store,
    async getEntry(id) {
      const found = await store.getEntry(id);
      const run = pending;
      pending = null;
      if (run !== null) await run();
      return found;
    },
  };
}

test("a poll's revision that lands between the read and the write makes the request try again on top", async () => {
  const s = setup();
  const entry = await first(s, "a1", timeline);
  const store = interleaved(s.h.store, async () => {
    const stored = await s.h.entry("alpha", "a1");
    const revised = { ...stored, revision: stored.revision + 1, version: stored.version + 1 };
    assert.equal(await s.h.store.updateEntry({ ...revised, status: "queued" }), true);
  });
  const result = await requestReread(store, entry.id, AUTO, s.h.clock.now());
  assert.equal(result.kind, "requested");
  const stored = await s.h.entry("alpha", "a1");
  assert.equal(stored.revision, entry.revision + 2);
  assert.equal(stored.version, entry.version + 2);
  assert.equal(stored.reread?.revision, stored.revision);
});

test("a read that claims the entry between the read and the write wins, and the request is refused", async () => {
  const s = setup();
  const entry = await first(s, "a1", timeline);
  const store = interleaved(s.h.store, async () => {
    await requestReread(s.h.store, entry.id, AUTO, s.h.clock.now());
    s.source.answer("a1", "hang");
    await s.h.handle({ kind: "read", entry: entry.id });
  });
  const result = await requestReread(store, entry.id, AUTO, s.h.clock.now());
  assert.equal(result.kind, "reading");
  assert.equal((await s.h.entry("alpha", "a1")).status, "reading");
});

test("a poll's revision before the read keeps the request, which the next read carries out", async () => {
  const s = setup();
  const entry = await first(s, "a1", timeline);
  await requestReread(s.h.store, entry.id, { model: null, delivery: "auto" }, s.h.clock.now());
  s.h.lose();
  // A poll revises before the read runs; the request was made for the revision below.
  const requested = await s.h.entry("alpha", "a1");
  const revised = {
    ...requested,
    revision: requested.revision + 1,
    facts: { n: 2 },
    version: requested.version + 1,
  };
  assert.equal(await s.h.store.updateEntry(revised), true);
  s.source.answer("a1", discard);
  await s.h.minutes(1);
  const read = await s.h.entry("alpha", "a1");
  assert.equal(read.revision, entry.revision + 2);
  assert.equal(read.readRevision, read.revision);
  // Carried out as a re-read: the discard leaves the listed entry where it stands.
  assert.equal(read.status, "listed");
  assert.deepEqual(read.reread, {
    model: null,
    delivery: "skip",
    requestedAt: requested.updatedAt,
    revision: read.revision,
  });
  const settled = s.h.log.records.filter((record) => record.event === "engine.reread.settled");
  assert.deepEqual(
    settled.map((record) => record.fields?.["revision"]),
    [read.revision],
  );
});

test("previously nothing, now a document: the entry is listed and notified", async () => {
  const s = setup();
  const before = await first(s, "a1", "nothing");
  assert.equal(before.status, "discarded");
  assert.equal(before.listedAt, null);
  const after = await reread(s, "a1", notify(2));
  assert.equal(after.status, "listed");
  assert.equal(after.outcome, "notify");
  assert.equal(after.tier, 2);
  assert.notEqual(after.readingId, before.readingId);
  assert.equal(
    (await s.h.store.getReading(after.readingId ?? ""))?.document?.headline,
    "Title a1 (r2)",
  );
  assert.equal(after.listedAt, s.h.clock.now());
  assert.equal(s.news.received.length, 1);
  assert.equal(s.news.messages[0]?.updated, false);
  // The old reading stays as history.
  assert.equal(
    (await s.h.store.getReading(before.readingId ?? ""))?.nothingReason,
    "Nothing in a1",
  );
});

test("previously a document, now nothing: the article and its message stay as they are", async () => {
  const s = setup();
  const before = await first(s, "a1", notify(3));
  assert.equal(s.news.received.length, 1);
  const after = await reread(s, "a1", "nothing");
  assert.equal(after.status, "listed");
  assert.equal(after.outcome, "notify");
  assert.equal(after.tier, 3);
  assert.equal(after.readingId, before.readingId);
  assert.equal(after.readRevision, 2);
  assert.deepEqual(after.reread, {
    ...AUTO,
    delivery: "skip",
    requestedAt: after.reread?.requestedAt,
    revision: 2,
  });
  const verdicts = await s.h.store.listVerdicts(after.id);
  assert.deepEqual(verdicts.at(-1)?.rule, NOTHING_RULE);
  assert.equal(s.news.calls.length, 1, "Discord is not touched");
});

test("previously failed: the re-read reads it as a first read", async () => {
  const s = setup();
  const before = await first(s, "a1", new AppError("invalid_data", "broken"));
  assert.equal(before.status, "failed");
  const after = await reread(s, "a1", timeline);
  assert.equal(after.status, "listed");
  assert.equal(after.outcome, "timeline");
  assert.equal(s.news.calls.length, 0);
});

const SEND: RereadOptions = { model: null, delivery: "send" };

test("a lower tier replaces the higher one, and auto leaves the posted message alone", async () => {
  const s = setup();
  await first(s, "a1", notify(3));
  const posted = await delivery(s.h, await s.h.entry("alpha", "a1"));
  assert.equal(posted?.providerMessageId, "news-1");
  const after = await reread(s, "a1", notify(1));
  assert.equal(after.tier, 1);
  await s.h.minutes(30);
  assert.equal(s.news.calls.length, 1, "auto never makes a second message");
  assert.deepEqual(await delivery(s.h, after), posted);
});

test("send posts the new result once more, as a new message marked as updated", async () => {
  const s = setup();
  await first(s, "a1", notify(3));
  const after = await reread(s, "a1", notify(1), SEND);
  assert.equal(after.tier, 1);
  assert.equal(s.news.received.length, 2);
  assert.equal(s.news.messages[0]?.updated, false);
  assert.equal(s.news.messages[1]?.updated, true);
  assert.equal(s.news.received[1]?.tier, 1);
  assert.equal(s.news.messages[1]?.document.headline, "Title a1 (r2)");
  const reposted = await delivery(s.h, after);
  assert.equal(reposted?.state, "sent");
  assert.equal(reposted?.providerMessageId, "news-2");
  assert.deepEqual(reposted?.reread, { readingId: after.readingId, mode: "send", updated: true });
});

test("a verdict that no longer notifies lowers the outcome and leaves the message as it was", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  const after = await reread(s, "a1", timeline);
  assert.equal(after.status, "listed");
  assert.equal(after.outcome, "timeline");
  assert.equal(after.tier, null);
  assert.equal(s.news.calls.length, 1);
  assert.equal((await delivery(s.h, after))?.state, "sent");
});

test("a verdict to discard never unlists: the page keeps its place and takes the new document", async () => {
  const s = setup();
  const before = await first(s, "a1", timeline);
  const after = await reread(s, "a1", discard);
  assert.equal(after.status, "listed");
  assert.equal(after.outcome, "timeline");
  assert.equal(after.listedAt, before.listedAt);
  assert.notEqual(after.readingId, before.readingId);
  assert.equal(after.reread?.delivery, "skip", "a replay delivers nothing either");
  assert.equal((await s.h.store.listVerdicts(after.id)).at(-1)?.outcome, "discard");
});

test("a discarded entry that is discarded again takes the new reading and stays unlisted", async () => {
  const s = setup();
  const before = await first(s, "a1", discard);
  const after = await reread(s, "a1", discard);
  assert.equal(after.status, "discarded");
  assert.equal(after.listedAt, null);
  assert.notEqual(after.readingId, before.readingId);
});

test("a tier raised above the floor is sent once, and a tier below the floor sends nothing", async () => {
  const s = setup({ minTier: 2 });
  await first(s, "a1", notify(1));
  const skipped = await delivery(s.h, await s.h.entry("alpha", "a1"));
  assert.equal(skipped?.state, "skipped");
  await reread(s, "a1", notify(3));
  assert.equal(s.news.received.length, 1);
  assert.equal(s.news.messages[0]?.updated, false);
  await reread(s, "a1", notify(1));
  assert.equal(s.news.calls.length, 1, "below the floor the sent message stays");
});

test("auto delivers before the deadline and leaves everything after it; send delivers anyway", async () => {
  const s = setup({ deadlineHours: 6 });
  await first(s, "late", notify(2));
  await first(s, "never", "nothing");
  assert.equal(s.news.received.length, 1);
  await s.h.minutes(7 * 60);

  await reread(s, "late", notify(3));
  await reread(s, "never", notify(3));
  assert.equal(s.news.calls.length, 1, "auto does nothing past the deadline");
  const never = await delivery(s.h, await s.h.entry("alpha", "never"));
  assert.equal(never?.state, "expired");

  await reread(s, "late", notify(3), SEND);
  await reread(s, "never", notify(3), SEND);
  assert.equal(s.news.received.length, 3, "each entry is posted once more");
  assert.deepEqual(
    s.news.messages.map((message) => [message.entry.title, message.updated]),
    [
      ["Title late", false],
      ["Title late", true],
      ["Title never", false],
    ],
  );
  const sent = await delivery(s.h, await s.h.entry("alpha", "never"));
  assert.equal(sent?.state, "sent");
  assert.deepEqual(sent?.reread, {
    readingId: (await s.h.entry("alpha", "never")).readingId,
    mode: "send",
    updated: false,
  });
  assert.ok((sent?.expiresAt ?? 0) > s.h.clock.now());
});

test("skip never touches the output, whatever the verdict", async () => {
  const s = setup();
  await first(s, "posted", notify(2));
  await first(s, "fresh", "nothing");
  const skip: RereadOptions = { model: null, delivery: "skip" };
  const posted = await reread(s, "posted", notify(3), skip);
  const fresh = await reread(s, "fresh", notify(3), skip);
  assert.equal(posted.tier, 3);
  assert.equal(fresh.status, "listed");
  assert.equal(s.news.calls.length, 1);
  assert.equal(await delivery(s.h, fresh), null);
  assert.equal(posted.reread?.delivery, "skip");
  // The queue delivers both read messages again within the lease.
  await s.h.handle({ kind: "read", entry: fresh.id });
  await s.h.handle({ kind: "read", entry: posted.id });
  await s.h.drain();
  await s.h.minutes(30);
  assert.equal(s.news.calls.length, 1);
  assert.equal(await delivery(s.h, fresh), null);
});

test("a replayed read job after a re-read that delivers nothing never posts", async () => {
  const s = setup();
  await first(s, "a1", "nothing");
  // Listed as notify with no delivery at all, as a re-read with skip leaves it.
  const listed = await reread(s, "a1", notify(2), { model: null, delivery: "skip" });
  assert.equal(listed.outcome, "notify");
  const results: readonly [string, Answer][] = [
    ["nothing", "nothing"],
    ["a verdict to discard", discard],
    ["a failure for good", new AppError("invalid_data", "broken")],
  ];
  for (const [name, answer] of results) {
    const after = await reread(s, "a1", answer);
    assert.equal(after.status, "listed", name);
    assert.equal(after.outcome, "notify", name);
    await s.h.handle({ kind: "read", entry: after.id });
    await s.h.drain();
    await s.h.minutes(30);
    assert.equal(s.news.calls.length, 0, name);
    assert.equal(await delivery(s.h, after), null, name);
  }
});

test("a message that may have arrived counts as posted: auto adds nothing, send posts marked", async () => {
  const s = setup();
  s.news.failNext(new AppError("outcome_unknown", "no answer"));
  await first(s, "a1", notify(2));
  assert.equal((await delivery(s.h, await s.h.entry("alpha", "a1")))?.state, "unknown");
  await s.h.minutes(15);
  await reread(s, "a1", notify(3));
  await s.h.minutes(15);
  assert.equal(s.news.calls.length, 1);
  await reread(s, "a1", notify(3), SEND);
  assert.equal(s.news.calls.length, 2);
  assert.equal(s.news.messages.at(-1)?.updated, true);
  assert.equal((await delivery(s.h, await s.h.entry("alpha", "a1")))?.state, "sent");
});

test("a replayed read job and later ticks never post a second time", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  const after = await reread(s, "a1", notify(3), SEND);
  assert.equal(s.news.received.length, 2);
  // The queue delivers the read message again within the lease, and once the post is settled.
  await s.h.handle({ kind: "read", entry: after.id });
  await s.h.drain();
  await s.h.minutes(30);
  assert.equal(s.news.calls.length, 2);
});

test("a read that stops after settling plans its re-read deliveries when the job comes back", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  const entry = await s.h.entry("alpha", "a1");
  s.source.answer("a1", notify(3));
  await requestReread(s.h.store, entry.id, SEND, s.h.clock.now());
  s.h.clock.advance(MINUTE);
  await s.h.tick();
  const jobs = s.h.lose();
  assert.ok(jobs.some((job) => job.kind === "read" && job.entry === entry.id));
  // The worker loses the store right after the entry is settled, before planning.
  const store = s.h.store as { getDelivery: EngineStore["getDelivery"] };
  const getDelivery = store.getDelivery;
  store.getDelivery = () => {
    store.getDelivery = getDelivery;
    return Promise.reject(new AppError("upstream_unavailable", "store unreachable"));
  };
  await assert.rejects(s.h.handle({ kind: "read", entry: entry.id }), {
    code: "upstream_unavailable",
  });
  const settled = await s.h.entry("alpha", "a1");
  assert.equal(settled.tier, 3);
  assert.equal(settled.reread?.revision, settled.readRevision);
  assert.equal((await delivery(s.h, entry))?.reread, null, "nothing was planned");
  // The queue delivers the job again.
  await s.h.handle({ kind: "read", entry: entry.id });
  await s.h.drain();
  assert.equal(s.news.received.length, 2);
  await s.h.handle({ kind: "read", entry: entry.id });
  await s.h.minutes(30);
  assert.equal(s.news.calls.length, 2, "planned once per reading");
  assert.equal(s.news.messages.at(-1)?.updated, true);
});

test("a retryable failure of a marked post is retried, and an ambiguous one never is", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  s.news.failNext(new AppError("upstream_unavailable", "503"));
  await reread(s, "a1", notify(3), SEND);
  await s.h.minutes(5);
  assert.equal(s.news.calls.length, 3);
  assert.equal(s.news.received.length, 2);
  assert.ok(s.news.messages.slice(1).every((message) => message.updated));

  s.news.failNext(new AppError("outcome_unknown", "no answer"));
  await reread(s, "a1", notify(2), SEND);
  await s.h.minutes(30);
  const row = await delivery(s.h, await s.h.entry("alpha", "a1"));
  assert.equal(row?.state, "unknown");
  assert.equal(s.news.calls.length, 4, "the ambiguous post is never repeated");
});

test("a marked post that expired or failed is never followed by an unmarked one", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  const entry = await s.h.entry("alpha", "a1");
  const row = async (): Promise<Delivery | null> => delivery(s.h, entry);

  // The marked post waits behind the pause until its life runs out.
  s.h.platform.paused.notifications = true;
  await reread(s, "a1", notify(3), SEND);
  s.h.clock.advance(49 * HOUR);
  s.h.platform.paused.notifications = false;
  await s.h.minutes(1);
  assert.equal((await row())?.state, "expired");
  assert.equal((await row())?.reread?.updated, true);

  // Neither auto nor an ordinary revision posts again.
  await reread(s, "a1", notify(3));
  s.source.answer("a1", notify(3));
  s.source.revisions.push({ key: "a1", change: { facts: { n: 2 }, reason: "n=2" } });
  await s.h.minutes(6);
  assert.equal((await s.h.entry("alpha", "a1")).readRevision, 4);
  assert.equal(s.news.calls.length, 1);

  s.news.failNext(new AppError("upstream_rejected", "403"));
  await reread(s, "a1", notify(3), SEND);
  assert.equal((await row())?.state, "failed");
  assert.equal((await row())?.reread?.updated, true);
  await reread(s, "a1", notify(3));
  await s.h.minutes(15);
  assert.equal(s.news.calls.length, 2);

  await reread(s, "a1", notify(1), SEND);
  assert.equal((await row())?.state, "sent");
  assert.deepEqual(
    s.news.messages.map((message) => message.updated),
    [false, true, true],
  );
  assert.equal(s.news.received.length, 2, "the first post and one marked post reached the channel");
});

test("a pinned model reaches every model call of the read and is recorded on the reading", async () => {
  const s = setup();
  await first(s, "a1", "nothing");
  s.h.llm.answer("fast", notify(2), { model: "commandcode/deepseek/deepseek-v4.1-flash" });
  const after = await reread(s, "a1", "llm", {
    model: "commandcode/deepseek/deepseek-v4.1-flash",
    delivery: "skip",
  });
  assert.deepEqual(
    s.h.llm.requests.map((request) => request.target),
    ["commandcode/deepseek/deepseek-v4.1-flash"],
  );
  const reading = await s.h.store.getReading(after.readingId ?? "");
  assert.equal(reading?.model, "commandcode/deepseek/deepseek-v4.1-flash");
  // An ordinary read afterwards uses the whole chain again.
  s.h.llm.answer("fast", timeline);
  s.source.answer("a1", "llm");
  s.source.revisions.push({ key: "a1", change: { facts: { n: 2 }, reason: "n=2" } });
  await s.h.minutes(6);
  assert.equal(s.h.llm.requests.at(-1)?.target, undefined);
});

test("a re-read that fails for good is over, and the next revision reads as usual", async () => {
  const s = setup();
  await first(s, "a1", notify(3));
  const after = await reread(s, "a1", new AppError("invalid_data", "broken"));
  assert.equal(after.status, "listed");
  assert.equal(after.reread, null);
  assert.equal(after.tier, 3);
  s.source.answer("a1", timeline);
  s.source.revisions.push({ key: "a1", change: { facts: { n: 2 }, reason: "n=2" } });
  await s.h.minutes(6);
  const read = await s.h.entry("alpha", "a1");
  assert.equal(read.readRevision, read.revision);
  assert.equal(read.outcome, "notify", "an ordinary read only promotes");
});

test("a retryable failure keeps the request for the next attempt", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  const entry = await s.h.entry("alpha", "a1");
  s.source.answer("a1", new AppError("upstream_unavailable", "503"), timeline);
  await requestReread(s.h.store, entry.id, AUTO, s.h.clock.now());
  await s.h.minutes(1);
  const waiting = await s.h.entry("alpha", "a1");
  assert.equal(waiting.status, "queued");
  assert.notEqual(waiting.reread, null);
  await s.h.minutes(5);
  const read = await s.h.entry("alpha", "a1");
  assert.equal(read.outcome, "timeline", "carried out as a re-read: the outcome went down");
});

test("the pause switches hold a re-read and its delivery until they are lifted", async () => {
  const s = setup();
  await first(s, "a1", notify(2));
  const entry = await s.h.entry("alpha", "a1");
  s.h.platform.paused.ai = true;
  s.source.answer("a1", notify(3));
  await requestReread(s.h.store, entry.id, SEND, s.h.clock.now());
  await s.h.minutes(15);
  assert.equal((await s.h.entry("alpha", "a1")).status, "queued");
  assert.equal(s.source.reads.length, 1);

  s.h.platform.paused.ai = false;
  s.h.platform.paused.notifications = true;
  await s.h.minutes(15);
  assert.equal((await s.h.entry("alpha", "a1")).tier, 3);
  assert.equal(s.news.calls.length, 1);

  s.h.platform.paused.notifications = false;
  await s.h.minutes(1);
  assert.equal(s.news.received.length, 2);
  assert.equal(s.news.messages.at(-1)?.updated, true);
});

test("a dry-run re-read reaches nothing, and a later live one posts marked", async () => {
  const source = testSource("alpha");
  const news = testOutput("news");
  const route: {
    from: string;
    to: string;
    minTier: 1;
    expiresAfterHours: number;
    dryRun?: boolean;
  } = { from: "alpha", to: "news", minTier: 1, expiresAfterHours: 48 };
  const h = harness({ sources: [source], outputs: { news }, routes: [route] });
  const s: Setup = { h, source, news };
  await first(s, "a1", notify(2));

  route.dryRun = true;
  await reread(s, "a1", notify(3), SEND);
  const dry = await delivery(h, await h.entry("alpha", "a1"));
  assert.equal(dry?.state, "sent");
  assert.equal(dry?.dryRun, true);
  assert.equal(dry?.reread?.updated, true);
  assert.equal(news.calls.length, 1, "a dry run reaches nothing");

  route.dryRun = false;
  await reread(s, "a1", notify(1), SEND);
  const live = await delivery(h, await h.entry("alpha", "a1"));
  assert.equal(live?.dryRun, false);
  assert.equal(live?.providerMessageId, "news-2");
  assert.deepEqual(
    news.messages.map((message) => [message.tier, message.updated]),
    [
      [2, false],
      [1, true],
    ],
  );
});

test("a delivery only ever run dry is posted as a first message", async () => {
  const source = testSource("alpha");
  const news = testOutput("news");
  const route: {
    from: string;
    to: string;
    minTier: 1;
    expiresAfterHours: number;
    dryRun?: boolean;
  } = { from: "alpha", to: "news", minTier: 1, expiresAfterHours: 48, dryRun: true };
  const h = harness({ sources: [source], outputs: { news }, routes: [route] });
  const s: Setup = { h, source, news };
  await first(s, "a1", notify(2));
  assert.equal(news.calls.length, 0);
  route.dryRun = false;
  await reread(s, "a1", notify(2));
  assert.equal(news.received.length, 1);
  assert.equal(news.messages[0]?.updated, false);
});
