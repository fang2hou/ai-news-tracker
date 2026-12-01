import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { deliveryId, entryId } from "../ids.ts";
import { outcomeRank } from "../outcome.ts";
import type { OutputMessage, Route } from "../output.ts";
import { releaseAt } from "../quiet.ts";
import type { DeliveryState, Entry, Job } from "../records.ts";
import { routeId } from "../routing.ts";
import type { ReadContext } from "../source.ts";
import { TEST_EPOCH } from "../testing/rows.ts";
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
import type { Answer, Facts, TestOutput, TestSource } from "./harness.ts";

const SEEDS = 8;
const STEPS = 300;
const CALM_MINUTES = 6 * 60;
const QUIET = { start: "22:00", end: "06:00", timeZone: "UTC" };
const TERMINAL: readonly DeliveryState[] = ["sent", "unknown", "failed", "expired"];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// A draw fixed by its parts, so a fake answers the same whatever order concurrent jobs reach it.
function draw(...parts: readonly (string | number)[]): number {
  let hash = 2_166_136_261;
  for (const char of parts.join("|")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16_777_619);
  }
  return mulberry32(hash)();
}

function chaoticAnswer(roll: number): Answer {
  if (roll < 0.04) return "hang";
  if (roll < 0.12) return new AppError("rate_limited", "slow down");
  if (roll < 0.15) return new AppError("upstream_rejected", "rejected");
  if (roll < 0.22) return "nothing";
  if (roll < 0.32) return discard;
  if (roll < 0.47) return timeline;
  if (roll < 0.67) return notify(1);
  if (roll < 0.84) return notify(2);
  return notify(3);
}

function calmAnswer(roll: number): Answer {
  if (roll < 0.3) return timeline;
  return notify(roll < 0.6 ? 2 : 3);
}

// A source whose reads answer from the seed, the entry and the attempt.
function scenarioSource(id: string, seed: number, every: number, calm: () => boolean): TestSource {
  const source = testSource(id, { pollEveryMinutes: every });
  const reads = new Map<string, number>();
  const read = source.read.bind(source);
  Object.assign(source, {
    read: (ctx: ReadContext, entry: Entry<Facts>) => {
      const attempt = (reads.get(entry.key) ?? 0) + 1;
      reads.set(entry.key, attempt);
      const roll = draw(seed, id, entry.key, entry.revision, attempt);
      source.answer(entry.key, calm() ? calmAnswer(roll) : chaoticAnswer(roll));
      return read(ctx, entry);
    },
  });
  return source;
}

// An output whose sends fail, hang or succeed from the seed, the entry and the attempt.
function scenarioOutput(id: string, seed: number, calm: () => boolean): TestOutput {
  const output = testOutput(id);
  const calls = new Map<string, number>();
  const send = output.send.bind(output);
  Object.assign(output, {
    send: (message: OutputMessage, ctx: Parameters<TestOutput["send"]>[1]) => {
      const attempt = (calls.get(message.entry.id) ?? 0) + 1;
      calls.set(message.entry.id, attempt);
      const roll = draw(seed, id, message.entry.id, attempt);
      if (!calm()) {
        if (roll < 0.04) output.failNext("hang");
        else if (roll < 0.1) output.failNext(new AppError("outcome_unknown", "no answer"));
        else if (roll < 0.24) {
          const retryAfterMs = Math.floor(roll * 400_000);
          output.failNext(new AppError("rate_limited", "429", { details: { retryAfterMs } }));
        } else if (roll < 0.28) output.failNext(new AppError("upstream_rejected", "400"));
      }
      return send(message, ctx);
    },
  });
  return output;
}

function shuffle<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a === undefined || b === undefined) continue;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

async function scenario(seed: number): Promise<void> {
  const rand = mulberry32(seed);
  let calm = false;
  const isCalm = (): boolean => calm;
  const hn = scenarioSource("hn", seed, 1, isCalm);
  const cl = scenarioSource("cl", seed, 2, isCalm);
  const news = scenarioOutput("news", seed, isCalm);
  const alerts = scenarioOutput("alerts", seed, isCalm);
  const maintainer = testOutput("maintainer");
  const routes: Route[] = [
    { from: "hn", to: "news", minTier: 2, paceMinutes: 10, expiresAfterHours: 2 },
    { from: "hn", to: "alerts", minTier: 3, quiet: QUIET, expiresAfterHours: 6 },
    { from: "cl", to: "news", minTier: 1, paceMinutes: 3, expiresAfterHours: 12 },
    {
      from: "cl",
      tags: ["x"],
      to: "alerts",
      minTier: 1,
      paceMinutes: 5,
      expiresAfterHours: 6,
      dryRun: true,
    },
  ];
  const outputs = { news, alerts };
  // 21:00 UTC, an hour before the quiet window of hn>alerts.
  const h = harness(
    { sources: [hn, cl], outputs, routes, maintainer },
    { start: TEST_EPOCH - 3 * HOUR },
  );
  const where = (step: number | string): string => `seed ${seed}, step ${step}`;

  const entries: string[] = [];
  const seen = new Map<string, Entry>();
  const deliveryStates = new Map<string, DeliveryState>();
  const rejections: unknown[] = [];

  // One job at a time, so a seed always replays the same run: in random order, with some
  // messages lost and some delivered twice.
  const handleAll = async (jobs: readonly Job[]): Promise<void> => {
    for (const job of shuffle(jobs, rand)) {
      const roll = rand();
      if (!calm && roll < 0.05) continue;
      const times = !calm && roll > 0.95 ? 2 : 1;
      for (let time = 0; time < times; time += 1) {
        await h.handle(job).catch((error: unknown) => rejections.push(error));
      }
    }
  };

  const drain = async (): Promise<void> => {
    for (let round = 0; round < 200; round += 1) {
      const jobs = h.queue.takeDue(h.clock.now());
      if (jobs.length === 0) return;
      await handleAll(jobs);
    }
    assert.fail("the queue never drained");
  };

  const check = async (step: number | string): Promise<void> => {
    assert.deepEqual(rejections, [], `${where(step)}: a job rejected`);
    for (const [key, output] of Object.entries(outputs)) {
      const received = output.received.map((call) => call.entry);
      assert.equal(
        new Set(received).size,
        received.length,
        `${where(step)}: ${key} got an entry twice`,
      );
      assert.deepEqual(output.notices, [], `${where(step)}: a notice reached ${key}`);
    }
    assert.equal(maintainer.calls.length, 0, `${where(step)}: news reached the maintainer`);
    for (const id of entries) {
      const entry = await h.store.getEntry(id);
      if (entry === null) continue;
      const before = seen.get(id);
      if (before !== undefined && before.outcome !== null) {
        assert.ok(entry.outcome !== null, `${where(step)}: ${entry.key} lost its outcome`);
        const rise = outcomeRank(entry.outcome) - outcomeRank(before.outcome);
        assert.ok(rise >= 0, `${where(step)}: ${entry.key} moved down`);
        if (rise === 0) {
          assert.ok(
            (entry.tier ?? 0) >= (before.tier ?? 0),
            `${where(step)}: ${entry.key} lost tier`,
          );
        }
      }
      if (before !== undefined && before.listedAt !== null) {
        assert.equal(
          entry.listedAt,
          before.listedAt,
          `${where(step)}: ${entry.key} left the timeline`,
        );
      }
      seen.set(id, entry);
      for (const delivery of await h.store.listDeliveries(id)) {
        const previous = deliveryStates.get(delivery.id);
        if (previous !== undefined && TERMINAL.includes(previous)) {
          assert.equal(delivery.state, previous, `${where(step)}: a ${previous} delivery changed`);
        }
        deliveryStates.set(delivery.id, delivery.state);
        assert.equal(
          entry.outcome,
          "notify",
          `${where(step)}: a delivery for a ${entry.outcome} entry`,
        );
      }
    }
  };

  let published = 0;
  for (let step = 0; step < STEPS; step += 1) {
    if (rand() < 0.3) {
      const source = rand() < 0.5 ? hn : cl;
      const key = `k${published}`;
      published += 1;
      source.publish(key, { tags: rand() < 0.5 ? ["x"] : [], facts: { n: 1 } });
      entries.push(await entryId(source.id, key));
    }
    if (rand() < 0.1 && published > 0) {
      const source = rand() < 0.5 ? hn : cl;
      const known = source.feed.at(Math.floor(rand() * source.feed.length));
      if (known !== undefined) {
        source.revisions.push({
          key: known.key,
          change: { facts: { n: step }, reason: "changed" },
        });
      }
    }
    if (rand() < 0.03) h.platform.paused.ai = !h.platform.paused.ai;
    if (rand() < 0.03) h.platform.paused.notifications = !h.platform.paused.notifications;
    h.clock.advance(Math.floor(rand() * 180) * 1000);
    if (rand() < 0.7) await h.tick();
    await drain();
    await check(step);
  }

  calm = true;
  h.platform.paused.ai = false;
  h.platform.paused.notifications = false;
  for (let minute = 0; minute < CALM_MINUTES; minute += 1) {
    h.clock.advance(MINUTE);
    await h.tick();
    await drain();
  }
  await check("end");

  // Everything settles once the world is calm.
  for (const id of entries) {
    const entry = await h.store.getEntry(id);
    assert.ok(entry !== null, `${where("end")}: an entry was never created`);
    assert.ok(
      ["listed", "discarded", "failed"].includes(entry.status),
      `${where("end")}: ${entry.key} is still ${entry.status}`,
    );
    for (const delivery of await h.store.listDeliveries(id)) {
      assert.ok(
        [...TERMINAL, "skipped"].includes(delivery.state),
        `${where("end")}: a delivery of ${entry.key} is still ${delivery.state}`,
      );
    }
  }

  // Pacing holds per route, for every send that may have reached its output, and for every row
  // that settled as possibly sent, dry runs included.
  const paces = new Map(routes.map((route) => [routeId(route), (route.paceMinutes ?? 0) * MINUTE]));
  const settled = new Map<string, number[]>();
  for (const id of entries) {
    for (const delivery of await h.store.listDeliveries(id)) {
      if (delivery.state !== "sent" && delivery.state !== "unknown") continue;
      settled.set(delivery.route, [...(settled.get(delivery.route) ?? []), delivery.updatedAt]);
    }
  }
  assert.ok((settled.get("cl[x]>alerts")?.length ?? 0) > 1, `${where("end")}: no dry runs`);
  for (const [route, times] of settled) {
    const pace = paces.get(route) ?? 0;
    const sorted = times.toSorted((a, b) => a - b);
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = (sorted[i] ?? 0) - (sorted[i - 1] ?? 0);
      assert.ok(gap >= pace, `${where("end")}: ${route} settled ${gap} ms apart`);
    }
  }
  for (const [key, output] of Object.entries(outputs)) {
    const byRoute = new Map<string, number[]>();
    for (const call of output.received) {
      const delivery = await h.store.getDelivery(await deliveryId(call.entry, key));
      assert.ok(delivery !== null);
      const times = byRoute.get(delivery.route) ?? [];
      times.push(call.at);
      byRoute.set(delivery.route, times);
      const route = routes.find((candidate) => routeId(candidate) === delivery.route);
      assert.ok(route !== undefined);
      assert.ok(
        call.tier >= route.minTier,
        `${where("end")}: below the floor on ${delivery.route}`,
      );
      assert.equal(
        releaseAt(call.at, route.quiet),
        call.at,
        `${where("end")}: sent in quiet hours`,
      );
    }
    for (const [route, times] of byRoute) {
      const pace = paces.get(route) ?? 0;
      for (let i = 1; i < times.length; i += 1) {
        const gap = (times[i] ?? 0) - (times[i - 1] ?? 0);
        assert.ok(gap >= pace, `${where("end")}: ${route} sent ${gap} ms apart`);
      }
    }
  }
}

test("random interleavings of ticks, jobs and time keep the engine's invariants", async () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) await scenario(seed);
});
