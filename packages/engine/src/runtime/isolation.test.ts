import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import type { EngineStore } from "../store.ts";
import { TEST_EPOCH } from "../testing/rows.ts";
import { MINUTE, harness, notify, testOutput, testSource } from "./harness.ts";

test("a source whose poll throws does not stop a healthy source in the same ticks", async () => {
  const broken = testSource("broken", { pollEveryMinutes: 1 }).publish("x1");
  broken.pollError = new AppError("secret_missing", "no key");
  const healthy = testSource("healthy", { pollEveryMinutes: 1 });
  const news = testOutput();
  const h = harness({
    sources: [broken, healthy],
    outputs: { news },
    routes: [
      { from: "broken", to: "news", minTier: 1, expiresAfterHours: 6 },
      { from: "healthy", to: "news", minTier: 1, expiresAfterHours: 6 },
    ],
  });
  for (let minute = 0; minute < 5; minute += 1) {
    healthy.publish(`h${minute}`).answer(`h${minute}`, notify(1));
    await h.tick();
    await h.drain();
    h.clock.advance(MINUTE);
  }
  assert.equal(healthy.polls, 5);
  assert.deepEqual(
    news.received.map((call) => [call.title, (call.at - TEST_EPOCH) / MINUTE]),
    [0, 1, 2, 3, 4].map((minute) => [`Title h${minute}`, minute]),
  );
  // Failing polls back off: two of five ticks found the broken source due.
  assert.equal(broken.polls, 2);
  const schedule = await h.store.getSchedule("broken");
  assert.equal(schedule?.consecutiveFailures, 2);
  assert.deepEqual(
    (await h.store.listOpenIncidents()).map((incident) => [incident.subject, incident.stage]),
    [["broken", "poll"]],
  );
});

test("a source whose reads always fail does not hold up a healthy source", async () => {
  const broken = testSource("broken").publish("x1").answer("x1", new AppError("timeout", "slow"));
  const healthy = testSource("healthy").publish("h1").answer("h1", notify(2));
  const news = testOutput();
  const h = harness({
    sources: [broken, healthy],
    outputs: { news },
    routes: [
      { from: "broken", to: "news", minTier: 1, expiresAfterHours: 6 },
      { from: "healthy", to: "news", minTier: 1, expiresAfterHours: 6 },
    ],
  });
  await h.tick();
  await h.drain();
  assert.deepEqual(
    news.received.map((call) => call.title),
    ["Title h1"],
  );
  await h.minutes(30);
  assert.equal((await h.entry("broken", "x1")).status, "failed");
  assert.equal((await h.entry("healthy", "h1")).status, "listed");
  assert.equal(news.received.length, 1);
});

test("a route whose output always fails does not hold up a healthy route", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 1 });
  const broken = testOutput("broken");
  broken.always = new AppError("upstream_unavailable", "503");
  const healthy = testOutput("healthy");
  const h = harness({
    sources: [source],
    outputs: { broken, healthy },
    routes: [
      { from: "alpha", to: "broken", minTier: 1, expiresAfterHours: 6 },
      { from: "alpha", to: "healthy", minTier: 1, expiresAfterHours: 6 },
    ],
  });
  for (let minute = 0; minute < 5; minute += 1) {
    source.publish(`a${minute}`).answer(`a${minute}`, notify(1));
    await h.tick();
    await h.drain();
    h.clock.advance(MINUTE);
  }
  assert.deepEqual(
    healthy.received.map((call) => (call.at - TEST_EPOCH) / MINUTE),
    [0, 1, 2, 3, 4],
  );
  assert.equal(broken.received.length, 0);
  assert.ok(broken.calls.length >= 5);
});

test("a tick part that fails does not stop the other parts", async () => {
  const alpha = testSource("alpha", { pollEveryMinutes: 1 });
  const beta = testSource("beta", { pollEveryMinutes: 1 });
  const h = harness({
    sources: [alpha, beta],
    outputs: { news: testOutput() },
    routes: [{ from: "beta", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  const store: EngineStore = h.store;
  const original = store.claimPoll.bind(store);
  Object.assign(store, {
    claimPoll: (source: string, lease: { now: number; until: number }) =>
      source === "alpha"
        ? Promise.reject(new AppError("upstream_unavailable", "store down"))
        : original(source, lease),
  });
  await h.tick();
  assert.deepEqual(
    h
      .lose()
      .map((job) => job.kind)
      .toSorted(),
    ["deliver", "poll"],
  );
  assert.ok(
    h.log.records.some(
      (record) => record.event === "engine.tick.failed" && record.fields["part"] === "poll alpha",
    ),
  );
});

test("a lost poll message is recovered when the claim lapses", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 15 }).publish("a1");
  const h = harness(
    {
      sources: [source],
      outputs: { news: testOutput() },
      routes: [],
    },
    { pollLeaseMs: 5 * MINUTE },
  );
  await h.tick();
  assert.deepEqual(
    h.lose().map((job) => job.kind),
    ["poll"],
  );
  await h.minutes(4);
  assert.equal(source.polls, 0);
  await h.minutes(1);
  assert.equal(source.polls, 1);
  assert.equal((await h.entry("alpha", "a1")).status, "listed");
});

test("a job rejects only when the store cannot be reached, and the redelivery finishes it", async () => {
  const source = testSource("alpha").publish("a1").answer("a1", notify(2));
  const news = testOutput();
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  for (const job of h.lose()) if (job.kind === "poll") await h.handle(job);
  const [read] = h.lose();
  assert.ok(read?.kind === "read");

  // The store fails while the read plans its deliveries, after the entry is listed.
  const store: EngineStore = h.store;
  const original = store.insertDelivery.bind(store);
  Object.assign(store, {
    insertDelivery: () => Promise.reject(new AppError("upstream_unavailable", "store down")),
  });
  await assert.rejects(h.engine.handle(read), { code: "upstream_unavailable" });
  Object.assign(store, { insertDelivery: original });
  assert.equal((await h.entry("alpha", "a1")).status, "listed");
  assert.equal(news.calls.length, 0);

  // The queue delivers the read again: it plans what the first attempt could not.
  await h.handle(read);
  await h.drain();
  assert.equal(news.received.length, 1);
  assert.equal(source.reads.length, 1);
});
