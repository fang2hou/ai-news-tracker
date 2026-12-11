import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { deliveryId } from "../ids.ts";
import type { Route } from "../output.ts";
import type { Tier } from "../records.ts";
import { TEST_EPOCH, deliveryRow, entryRow } from "../testing/rows.ts";
import { HOUR, MINUTE, harness, notify, testOutput, testSource } from "./harness.ts";
import type { Harness, TestOutput, TestSource } from "./harness.ts";

const TIERS: readonly Tier[] = [1, 2, 3, 1, 2, 3, 1, 2, 3, 1];

// The minute each item reached `output`, by entry title.
function sends(output: TestOutput): [string, number][] {
  return output.received.map((call) => [
    call.title.replace("Title ", ""),
    (call.at - TEST_EPOCH) / MINUTE,
  ]);
}

interface Burst {
  readonly h: Harness;
  readonly hn: TestSource;
  readonly news: TestOutput;
  readonly alerts: TestOutput;
}

/**
 * Ten notify entries from `hn`, one a minute with the tiers above, on a route paced to one per
 * ten minutes. `cl` sends to the same output and `hn` to a second output, both unpaced.
 */
async function burst(expiresAfterHours: number): Promise<Burst> {
  const hn = testSource("hn", { pollEveryMinutes: 1 });
  const cl = testSource("cl", { pollEveryMinutes: 1 });
  const news = testOutput("news");
  const alerts = testOutput("alerts");
  const h = harness({
    sources: [hn, cl],
    outputs: { news, alerts },
    routes: [
      { from: "hn", to: "news", minTier: 1, paceMinutes: 10, expiresAfterHours },
      { from: "hn", to: "alerts", minTier: 3, expiresAfterHours: 6 },
      { from: "cl", to: "news", minTier: 1, expiresAfterHours: 6 },
    ],
  });
  for (const [index, tier] of TIERS.entries()) {
    hn.publish(`h${index}`).answer(`h${index}`, notify(tier));
    if (index === 3) cl.publish("c1").answer("c1", notify(1));
    await h.tick();
    await h.drain();
    h.clock.advance(MINUTE);
  }
  await h.tick();
  await h.drain();
  return { h, hn, news, alerts };
}

test("a burst on a paced route goes out by tier then age and delays no other route", async () => {
  const { h, news, alerts } = await burst(6);
  await h.minutes(100);
  assert.deepEqual(sends(news), [
    ["h0", 0],
    ["c1", 3],
    ["h2", 10],
    ["h5", 20],
    ["h8", 30],
    ["h1", 40],
    ["h4", 50],
    ["h7", 60],
    ["h3", 70],
    ["h6", 80],
    ["h9", 90],
  ]);
  assert.deepEqual(sends(alerts), [
    ["h2", 2],
    ["h5", 5],
    ["h8", 8],
  ]);
});

test("under a burst the oldest low-tier rows expire and stay on the timeline", async () => {
  const { h, news } = await burst(1);
  await h.minutes(100);
  assert.deepEqual(sends(news), [
    ["h0", 0],
    ["c1", 3],
    ["h2", 10],
    ["h5", 20],
    ["h8", 30],
    ["h1", 40],
    ["h4", 50],
    ["h7", 60],
  ]);
  const listed = new Set(
    (await h.store.listTimeline({ limit: 50 })).entries.map((entry) => entry.key),
  );
  for (const key of ["h3", "h6", "h9"]) {
    const entry = await h.entry("hn", key);
    const delivery = await h.store.getDelivery(await deliveryId(entry.id, "news"));
    assert.equal(delivery?.state, "expired", key);
    assert.equal(delivery?.tier, 1, key);
    assert.ok(listed.has(key), key);
  }
  assert.equal(listed.size, 11);
});

test("deliveries planned at night go out at once", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 1 });
  const news = testOutput();
  const h = harness(
    {
      sources: [source],
      outputs: { news },
      routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 2 }],
    },
    // 2025-12-31 22:50 UTC.
    { start: TEST_EPOCH - 70 * MINUTE },
  );
  source.publish("before").answer("before", notify(1));
  await h.tick();
  await h.drain();
  assert.deepEqual(sends(news), [["before", -70]]);

  await h.minutes(20);
  source.publish("late").answer("late", notify(2));
  await h.minutes(1);
  // Planned at 23:11 with two hours to live, sent in the same minute.
  const planned = TEST_EPOCH - 49 * MINUTE;
  const entry = await h.entry("alpha", "late");
  const delivery = await h.store.getDelivery(await deliveryId(entry.id, "news"));
  assert.equal(delivery?.state, "sent");
  assert.equal(delivery?.expiresAt, planned + 2 * HOUR);
  assert.deepEqual(sends(news), [
    ["before", -70],
    ["late", -49],
  ]);
});

function paced(
  paceMinutes: number,
  start: number,
): { h: Harness; source: TestSource; news: TestOutput } {
  const source = testSource("alpha", { pollEveryMinutes: 1 });
  const news = testOutput();
  const h = harness(
    {
      sources: [source],
      outputs: { news },
      routes: [{ from: "alpha", to: "news", minTier: 1, paceMinutes, expiresAfterHours: 1 }],
    },
    { start },
  );
  source.publish("first").answer("first", notify(2));
  source.publish("second").answer("second", notify(1));
  return { h, source, news };
}

test("a row paced within its life is sent when the pace window ends, at any hour", async () => {
  // Planned at 22:50 with an hour to live and paced until 23:20.
  const { h, news } = paced(30, TEST_EPOCH - 70 * MINUTE);
  await h.tick();
  await h.drain();
  await h.minutes(8 * 60 + 15);
  assert.deepEqual(sends(news), [
    ["first", -70],
    ["second", -40],
  ]);
});

test("a row paced past its life expires when the pace window ends", async () => {
  // Planned at 21:00 with an hour to live and paced until midnight.
  const { h, news } = paced(180, TEST_EPOCH - 3 * HOUR);
  await h.tick();
  await h.drain();
  await h.minutes(10 * 60 + 15);
  assert.deepEqual(sends(news), [["first", -180]]);
  const second = await h.entry("alpha", "second");
  const delivery = await h.store.getDelivery(await deliveryId(second.id, "news"));
  assert.equal(delivery?.state, "expired");
  assert.equal(delivery?.updatedAt, TEST_EPOCH);
});

test("a stored pending row at or past its expiry settles as expired without a send", async () => {
  // An hour past, as a row planned before an upgrade may be, and exactly at its expiry.
  for (const expiresAt of [TEST_EPOCH - HOUR, TEST_EPOCH]) {
    const news = testOutput("news");
    const route: Route = { from: "alpha", to: "news", minTier: 1, expiresAfterHours: 2 };
    const h = harness({ sources: [testSource("alpha")], outputs: { news }, routes: [route] });
    const row = deliveryRow({
      route: "alpha>news",
      output: "news",
      createdAt: expiresAt - 2 * HOUR,
      updatedAt: expiresAt - 2 * HOUR,
      expiresAt,
    });
    await h.store.insertDelivery(row);
    await h.handle({ kind: "deliver", route: "alpha>news" });
    const settled = await h.store.getDelivery(row.id);
    assert.equal(settled?.state, "expired", String(expiresAt));
    assert.equal(settled?.updatedAt, TEST_EPOCH, String(expiresAt));
    assert.equal(news.calls.length, 0, String(expiresAt));
  }
});

test("a queued delivery crossing the current deadline during store reads expires without sending", async () => {
  const news = testOutput();
  const route: Route = {
    from: "alpha",
    to: "news",
    minTier: 1,
    expiresAfterHours: 168,
    deadline: () => TEST_EPOCH + 1,
  };
  const h = harness({ sources: [testSource("alpha")], outputs: { news }, routes: [route] });
  const entry = entryRow({ source: "alpha" });
  await h.store.insertEntry(entry);
  const getEntry = h.store.getEntry.bind(h.store);
  Object.assign(h.store, {
    getEntry: (id: string) => {
      h.clock.advance(1);
      return getEntry(id);
    },
  });
  const row = deliveryRow({
    entryId: entry.id,
    route: "alpha>news",
    output: "news",
    expiresAt: TEST_EPOCH + HOUR,
  });
  await h.store.insertDelivery(row);
  await h.handle({ kind: "deliver", route: row.route });
  const settled = await h.store.getDelivery(row.id);
  assert.equal(settled?.state, "expired");
  assert.equal(settled?.expiresAt, TEST_EPOCH + 1);
  assert.equal(news.calls.length, 0);
});

function twoRoutes(
  news: TestOutput,
  alerts = testOutput("alerts"),
): { h: Harness; a: TestSource; b: TestSource } {
  const a = testSource("a", { pollEveryMinutes: 1 });
  const b = testSource("b", { pollEveryMinutes: 1 });
  const h = harness({
    sources: [a, b],
    outputs: { news, alerts },
    routes: [
      { from: "a", to: "news", minTier: 1, paceMinutes: 10, expiresAfterHours: 6 },
      { from: "b", to: "news", minTier: 1, paceMinutes: 10, expiresAfterHours: 6 },
    ],
  });
  return { h, a, b };
}

test("an ambiguous send is never repeated and holds only its route for one pace interval", async () => {
  const news = testOutput("news").failNext(new AppError("outcome_unknown", "no answer"));
  const { h, a, b } = twoRoutes(news);
  a.publish("a1").answer("a1", notify(3));
  a.publish("a2").answer("a2", notify(2));
  await h.tick();
  await h.drain();
  b.publish("b1").answer("b1", notify(1));
  await h.minutes(60);

  assert.deepEqual(sends(news), [
    ["a1", 0],
    ["b1", 1],
    ["a2", 10],
  ]);
  assert.equal(news.calls.filter((call) => call.title === "Title a1").length, 1);
  const a1 = await h.entry("a", "a1");
  const delivery = await h.store.getDelivery(await deliveryId(a1.id, "news"));
  assert.equal(delivery?.state, "unknown");
  assert.equal(delivery?.lastErrorCode, "outcome_unknown");
});

test("a retryable send waits for its backoff or the delay it asks for, and attempts are bounded", async () => {
  const news = testOutput("news").failNext(
    new AppError("rate_limited", "slow down", { details: { retryAfterMs: 90_000 } }),
    new AppError("upstream_unavailable", "503"),
  );
  news.always = new AppError("timeout", "slow");
  const source = testSource("alpha", { pollEveryMinutes: 60 })
    .publish("a1")
    .answer("a1", notify(2));
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  await h.drain();
  const entry = await h.entry("alpha", "a1");
  const id = await deliveryId(entry.id, "news");
  const first = await h.store.getDelivery(id);
  assert.deepEqual(
    [first?.state, first?.attempts, first?.notBefore, first?.lastErrorCode],
    ["pending", 1, TEST_EPOCH + 90_000, "rate_limited"],
  );

  await h.minutes(2);
  const second = await h.store.getDelivery(id);
  assert.deepEqual(
    [second?.state, second?.attempts, second?.notBefore],
    ["pending", 2, TEST_EPOCH + 2 * MINUTE + 2 * MINUTE],
  );

  await h.minutes(120);
  const last = await h.store.getDelivery(id);
  assert.equal(last?.state, "failed");
  assert.equal(last?.attempts, 5);
  assert.equal(last?.lastErrorCode, "timeout");
  assert.deepEqual(
    news.calls.map((call) => (call.at - TEST_EPOCH) / MINUTE),
    [0, 2, 4, 14, 44],
  );
  assert.equal(news.received.length, 0);
});

test("a delay an output asks for is rounded up and held to an hour, so the row stays storable", async () => {
  for (const [retryAfterMs, wait] of [
    [90_000.5, 90_001],
    [1e300, HOUR],
  ] as const) {
    const news = testOutput("news").failNext(
      new AppError("rate_limited", "slow down", { details: { retryAfterMs } }),
    );
    const source = testSource("alpha", { pollEveryMinutes: 60 })
      .publish("a1")
      .answer("a1", notify(2));
    const h = harness({
      sources: [source],
      outputs: { news },
      routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
    });
    await h.tick();
    await h.drain();
    const entry = await h.entry("alpha", "a1");
    const id = await deliveryId(entry.id, "news");
    const row = await h.store.getDelivery(id);
    assert.deepEqual([row?.state, row?.notBefore], ["pending", TEST_EPOCH + wait]);

    await h.minutes(61);
    assert.equal((await h.store.getDelivery(id))?.state, "sent");
  }
});

test("a permanent send failure fails the row and the route moves on", async () => {
  const news = testOutput("news").failNext(new AppError("upstream_rejected", "400"));
  const source = testSource("alpha", { pollEveryMinutes: 60 });
  source.publish("a1").answer("a1", notify(3));
  source.publish("a2").answer("a2", notify(2));
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  await h.drain();
  const a1 = await h.entry("alpha", "a1");
  assert.equal((await h.store.getDelivery(await deliveryId(a1.id, "news")))?.state, "failed");
  assert.deepEqual(sends(news), [["a2", 0]]);
  await h.minutes(30);
  assert.equal(news.calls.length, 2);
});

test("a sender that dies leaves its row sending until the lease ends; it is never sent again", async () => {
  const news = testOutput("news").failNext("hang");
  const source = testSource("alpha", { pollEveryMinutes: 60 });
  source.publish("a1").answer("a1", notify(3));
  source.publish("a2").answer("a2", notify(2));
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  await h.drain();
  const a1 = await h.entry("alpha", "a1");
  const id = await deliveryId(a1.id, "news");
  assert.equal((await h.store.getDelivery(id))?.state, "sending");

  await h.minutes(1);
  assert.equal(news.calls.length, 1);
  await h.minutes(1);
  const settled = await h.store.getDelivery(id);
  assert.equal(settled?.state, "unknown");
  assert.equal(settled?.lastErrorCode, "send_lease_expired");
  assert.deepEqual(sends(news), [
    ["a1", 0],
    ["a2", 2],
  ]);
  await h.minutes(30);
  assert.equal(news.calls.length, 2);
});

test("a dry-run route follows the whole path, pacing included, without calling the output", async () => {
  const news = testOutput("news");
  const source = testSource("alpha", { pollEveryMinutes: 60 });
  source.publish("a1").answer("a1", notify(3));
  source.publish("a2").answer("a2", notify(2));
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [
      { from: "alpha", to: "news", minTier: 1, paceMinutes: 5, expiresAfterHours: 6, dryRun: true },
    ],
  });
  await h.tick();
  await h.drain();
  const ids = await Promise.all(
    ["a1", "a2"].map(async (key) => deliveryId((await h.entry("alpha", key)).id, "news")),
  );
  const states = async (): Promise<unknown[]> =>
    Promise.all(
      ids.map(async (id) => {
        const row = await h.store.getDelivery(id);
        return [row?.state, row?.dryRun, row?.providerMessageId];
      }),
    );
  assert.deepEqual(await states(), [
    ["sent", true, null],
    ["pending", true, null],
  ]);
  await h.minutes(5);
  assert.deepEqual(await states(), [
    ["sent", true, null],
    ["sent", true, null],
  ]);
  assert.equal(news.calls.length, 0);
});

test("a lost deliver message is recovered by the next tick", async () => {
  const news = testOutput("news");
  const source = testSource("alpha", { pollEveryMinutes: 60 })
    .publish("a1")
    .answer("a1", notify(1));
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  for (const job of h.lose()) if (job.kind === "poll") await h.handle(job);
  for (const job of h.lose()) if (job.kind === "read") await h.handle(job);
  assert.deepEqual(
    h.lose().map((job) => job.kind),
    ["deliver"],
  );
  assert.equal(news.calls.length, 0);
  await h.minutes(1);
  assert.deepEqual(sends(news), [["a1", 1]]);
});

test("a delivery whose entry has no document fails without calling the output", async () => {
  const news = testOutput("news");
  const route: Route = { from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 };
  const h = harness({ sources: [testSource("alpha")], outputs: { news }, routes: [route] });
  const entry = entryRow({
    source: "alpha",
    status: "listed",
    outcome: "notify",
    tier: 2,
    listedAt: TEST_EPOCH,
  });
  await h.store.insertEntry(entry);
  const row = deliveryRow({ entryId: entry.id, route: "alpha>news", output: "news" });
  await h.store.insertDelivery(row);
  await h.handle({ kind: "deliver", route: "alpha>news" });
  const settled = await h.store.getDelivery(row.id);
  assert.equal(settled?.state, "failed");
  assert.equal(settled?.lastErrorCode, "no_document");
  assert.equal(news.calls.length, 0);
});
