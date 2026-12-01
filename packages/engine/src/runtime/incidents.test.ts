import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { TEST_EPOCH } from "../testing/rows.ts";
import { MINUTE, harness, notify, testOutput, testSource } from "./harness.ts";
import type { Harness, TestOutput, TestSource } from "./harness.ts";

interface Setup {
  readonly h: Harness;
  readonly source: TestSource;
  readonly news: TestOutput;
  readonly maintainer: TestOutput;
}

function withMaintainer(pollEveryMinutes = 1): Setup {
  const source = testSource("alpha", { pollEveryMinutes });
  const news = testOutput("news");
  const maintainer = testOutput("maintainer");
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
    maintainer,
  });
  return { h, source, news, maintainer };
}

// Polls once per due slot until `count` polls have run.
async function polls(setup: Setup, count: number): Promise<void> {
  const target = setup.source.polls + count;
  for (let minute = 0; minute < 24 * 60 && setup.source.polls < target; minute += 1) {
    await setup.h.minutes(1);
  }
}

test("an incident is announced once at three failures and its recovery once", async () => {
  const setup = withMaintainer();
  const { h, source, news, maintainer } = setup;
  source.pollError = new AppError("upstream_unavailable", "down");
  await h.tick();
  await h.drain();
  await polls(setup, 1);
  assert.equal(maintainer.notices.length, 0);
  await polls(setup, 1);
  assert.equal(maintainer.notices.length, 1);
  const [problem] = maintainer.notices;
  assert.equal(problem?.severity, "problem");
  assert.equal(problem?.title, "alpha poll is failing");
  assert.match(problem?.body ?? "", /^3 consecutive failures since 2026-01-01T00:00:00\.000Z\./u);
  assert.match(problem?.body ?? "", /Last error: upstream_unavailable/u);
  assert.doesNotMatch(problem?.body ?? "", /down/u);

  await polls(setup, 3);
  assert.equal(maintainer.notices.length, 1);
  const [incident] = await h.store.listOpenIncidents();
  assert.equal(incident?.failures, 6);
  assert.notEqual(incident?.announcedAt, null);

  source.pollError = null;
  await polls(setup, 2);
  assert.deepEqual(
    maintainer.notices.map((notice) => [notice.severity, notice.title]),
    [
      ["problem", "alpha poll is failing"],
      ["recovered", "alpha poll recovered"],
    ],
  );
  assert.deepEqual(await h.store.listOpenIncidents(), []);
  assert.equal(news.calls.length, 0);
  assert.equal(news.notices.length, 0);
});

test("an incident open thirty minutes is announced by the tick without another failure", async () => {
  const setup = withMaintainer(60);
  const { h, source, maintainer } = setup;
  source.publish("a1").answer("a1", new AppError("upstream_rejected", "bad request"));
  await h.tick();
  await h.drain();
  const [incident] = await h.store.listOpenIncidents();
  assert.equal(incident?.stage, "read");
  assert.equal(incident?.failures, 1);
  await h.minutes(29);
  assert.equal(maintainer.notices.length, 0);
  await h.minutes(1);
  assert.deepEqual(
    maintainer.notices.map((notice) => [notice.title, notice.at - TEST_EPOCH]),
    [["alpha read is failing", 30 * MINUTE]],
  );
  await h.minutes(30);
  assert.equal(maintainer.notices.length, 1);
});

test("a recovery is not announced when the problem never was", async () => {
  const setup = withMaintainer();
  const { h, source, maintainer } = setup;
  source.pollError = new AppError("timeout", "slow");
  await h.tick();
  await h.drain();
  source.pollError = null;
  await polls(setup, 1);
  assert.deepEqual(await h.store.listOpenIncidents(), []);
  assert.equal(maintainer.notices.length, 0);
});

test("concurrent failures announce the incident once", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 60 });
  const maintainer = testOutput("maintainer");
  for (let i = 0; i < 8; i += 1) {
    source.publish(`a${i}`).answer(`a${i}`, new AppError("upstream_rejected", "no"));
  }
  const h = harness({ sources: [source], outputs: {}, routes: [], maintainer });
  await h.tick();
  const [poll] = h.lose();
  assert.ok(poll?.kind === "poll");
  await h.handle(poll);
  const reads = h.lose();
  assert.equal(reads.length, 8);
  await Promise.all(reads.map((job) => h.handle(job)));
  assert.equal((await h.store.listOpenIncidents())[0]?.failures, 8);
  assert.equal(maintainer.notices.length, 1);
});

test("a maintainer channel that fails does not fail the job", async () => {
  const setup = withMaintainer();
  const { h, source, maintainer } = setup;
  Object.assign(maintainer, {
    notice: () => Promise.reject(new AppError("upstream_unavailable", "maintainer down")),
  });
  source.pollError = new AppError("timeout", "slow");
  await h.tick();
  await h.drain();
  await polls(setup, 2);
  assert.ok(h.log.records.some((record) => record.event === "engine.maintainer.notice_failed"));
  assert.notEqual((await h.store.listOpenIncidents())[0]?.announcedAt, null);
});

test("without a maintainer, incidents are recorded and nothing is announced", async () => {
  const source = testSource("alpha", { pollEveryMinutes: 1 });
  source.pollError = new AppError("timeout", "slow");
  const news = testOutput("news");
  const h = harness({
    sources: [source],
    outputs: { news },
    routes: [{ from: "alpha", to: "news", minTier: 1, expiresAfterHours: 6 }],
  });
  await h.tick();
  await h.drain();
  await h.minutes(60);
  const [incident] = await h.store.listOpenIncidents();
  assert.ok((incident?.failures ?? 0) >= 3);
  assert.equal(incident?.announcedAt, null);
  assert.equal(news.notices.length, 0);
});

test("a delivery failure is an incident of the route's source", async () => {
  const setup = withMaintainer(60);
  const { h, source, news, maintainer } = setup;
  news.always = new AppError("upstream_rejected", "400");
  for (let i = 0; i < 3; i += 1) source.publish(`a${i}`).answer(`a${i}`, notify(1));
  await h.tick();
  await h.drain();
  const [incident] = await h.store.listOpenIncidents();
  assert.deepEqual(
    [incident?.source, incident?.stage, incident?.failures],
    ["alpha", "deliver", 3],
  );
  assert.deepEqual(
    maintainer.notices.map((notice) => notice.title),
    ["alpha deliver is failing"],
  );
});
