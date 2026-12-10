import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Relevance } from "@tracker/editorial";

import { parseConfig } from "./config.ts";
import type { HnConfig } from "./config.ts";
import {
  activityFactor,
  heatLevel,
  heatOf,
  relevanceWeight,
  sampledFeatures,
  scaleByActivity,
  scoreStory,
} from "./scoring.ts";
import type { Features, Gate, Sample, Scoring } from "./scoring.ts";
import { keepSamples, sampleCap } from "./state.ts";

interface Expected {
  readonly vp: number;
  readonly vc: number;
  readonly acc: number;
  readonly climb: number;
  readonly heat: number;
  readonly level: string | null;
  readonly gates: readonly Gate[];
}

interface SeriesFixture {
  readonly stories: readonly {
    readonly id: number;
    readonly relevance: Relevance | null;
    readonly publishedAt: number;
    readonly samples: readonly ([number, number | null, number, number] | null)[];
  }[];
  readonly polls: readonly {
    readonly at: number;
    readonly activity: number;
    readonly stories: Readonly<Record<string, Expected>>;
  }[];
}

const series = JSON.parse(
  readFileSync(new URL("../fixtures/series.json", import.meta.url), "utf8"),
) as SeriesFixture;
const config = parseConfig({});
const close = (actual: number, expected: number): boolean => Math.abs(actual - expected) < 1e-8;

function features(over: Partial<Features>): Features {
  return { vp: 0, vc: 0, acc: 0, climb: 0, points: 0, comments: 0, rank: 3, ageH: 2, ...over };
}

function gatesOf(
  scoring: Scoring,
  relevance: Relevance,
  points: number,
  comments: number,
  vc: number,
): readonly Gate[] {
  return scoreStory({
    features: features({ vc, points, comments }),
    history: { heat: [0, 0, 0, 0, 0], ranks: [3, 3, 3, 3, 3] },
    scoring,
    relevance,
    productRelease: null,
    productGate: false,
  }).gates;
}

function hot(scoring: Scoring, relevance: Relevance | null, points: number): readonly Gate[] {
  return scoreStory({
    features: { vp: 200, vc: 100, acc: 200, climb: 20, points, comments: 0, rank: 1, ageH: 1 },
    history: { heat: [], ranks: [] },
    scoring,
    relevance,
    productRelease: null,
    productGate: false,
  }).gates;
}

test("the recorded series scores as the predecessor scored it, poll by poll, from capped samples", () => {
  const recorded = parseConfig({ gates: { sustained: { minPoints: 225 } } });
  const kept = new Map<number, Sample[]>();
  let compared = 0;
  for (const [index, poll] of series.polls.entries()) {
    const scored: {
      id: number;
      relevance: Relevance | null;
      sampled: NonNullable<ReturnType<typeof sampledFeatures>>;
    }[] = [];
    const vps: number[] = [];
    for (const story of series.stories) {
      const tuple = story.samples[index];
      if (tuple === null || tuple === undefined) continue;
      const [at, rank, points, comments] = tuple;
      const samples = keepSamples(kept.get(story.id) ?? [], { at, rank, points, comments }, config);
      kept.set(story.id, samples);
      const sampled = sampledFeatures(samples, story.publishedAt, poll.at, config);
      assert.ok(sampled !== undefined);
      if (sampled.sample.rank !== null && sampled.hasVelocity) vps.push(sampled.sample.vp);
      scored.push({ id: story.id, relevance: story.relevance, sampled });
    }
    const activity = activityFactor(vps, config.activity);
    assert.ok(close(activity, poll.activity), `activity at poll ${index}`);
    const scoring = scaleByActivity(recorded, activity);
    for (const { id, relevance, sampled } of scored) {
      const expected = poll.stories[String(id)];
      assert.ok(expected !== undefined, `story ${id} at poll ${index}`);
      const weight = relevanceWeight(relevance, config.relevance);
      const score = scoreStory({
        features: sampled.sample,
        history: {
          heat: sampled.history.map((one) => heatOf(one, scoring, weight)),
          ranks: sampled.history.map((one) => one.rank),
        },
        scoring,
        relevance,
        productRelease: null,
        productGate: config.productReleases,
      });
      const where = `story ${id} at poll ${index}`;
      assert.ok(close(sampled.sample.vp, expected.vp), `vp of ${where}`);
      assert.ok(close(sampled.sample.vc, expected.vc), `vc of ${where}`);
      assert.ok(close(sampled.sample.acc, expected.acc), `acc of ${where}`);
      assert.equal(sampled.sample.climb, expected.climb, `climb of ${where}`);
      assert.ok(close(score.heat, expected.heat), `heat of ${where}`);
      assert.equal(score.level, expected.level, `level of ${where}`);
      assert.deepEqual(score.gates, expected.gates, `gates of ${where}`);
      compared += 1;
    }
  }
  assert.ok(compared > 400);
  assert.ok([...kept.values()].every((samples) => samples.length <= sampleCap(config)));
});

const firstGate = (id: number): number =>
  series.polls.findIndex((poll) => (poll.stories[String(id)]?.gates.length ?? 0) > 0);

test("the recorded series qualifies the burst, discussion and sustained stories at the predecessor's polls", () => {
  assert.equal(firstGate(1001), 7);
  assert.equal(firstGate(1002), 1);
  assert.equal(firstGate(1003), 12);
  for (const quiet of [1004, 1005, 1006, 1007]) assert.equal(firstGate(quiet), -1);
});

test("the gate floors are 90, 90 and 220, and 72, 72 and 176 for a core story", () => {
  const scoring: Scoring = config;
  assert.ok(!hot(scoring, "adjacent", 85).includes("G1"));
  assert.ok(hot(scoring, "core", 85).includes("G1"));
  assert.ok(hot(scoring, "core", 72).includes("G1"));
  assert.ok(!hot(scoring, "core", 71).includes("G1"));
  assert.ok(hot(scoring, "adjacent", 90).includes("G1"));
  assert.ok(!gatesOf(scoring, "adjacent", 10, 85, 40).includes("G2"));
  assert.ok(gatesOf(scoring, "core", 10, 85, 40).includes("G2"));
  assert.ok(gatesOf(scoring, "adjacent", 10, 90, 40).includes("G2"));
  assert.ok(!gatesOf(scoring, "adjacent", 210, 0, 0).includes("G3"));
  assert.ok(gatesOf(scoring, "core", 210, 0, 0).includes("G3"));
  assert.ok(gatesOf(scoring, "core", 176, 0, 0).includes("G3"));
  assert.ok(!gatesOf(scoring, "core", 175, 0, 0).includes("G3"));
  assert.ok(!gatesOf(scoring, "adjacent", 219, 0, 0).includes("G3"));
  assert.ok(gatesOf(scoring, "adjacent", 220, 0, 0).includes("G3"));
});

test("an unrelated or unjudged story has no gate however hot it runs, until the block is off", () => {
  assert.deepEqual(hot(config, "unrelated", 500), []);
  assert.deepEqual(hot(config, null, 500), []);
  const open = parseConfig({ relevance: { blockUnrelated: false } });
  assert.ok(hot(open, null, 500).includes("G1"));
  // Weighted to 60, an unrelated story needs a second hot sample in a row.
  assert.ok(!hot(open, "unrelated", 500).includes("G1"));
  const twice = scoreStory({
    features: { vp: 200, vc: 100, acc: 200, climb: 20, points: 500, comments: 0, rank: 1, ageH: 1 },
    history: { heat: [60], ranks: [1] },
    scoring: open,
    relevance: "unrelated",
    productRelease: null,
    productGate: false,
  });
  assert.deepEqual(twice.gates, ["G1"]);
});

test("a story at 179 points and 286 comments qualifies through discussion unless its title is unrelated", () => {
  assert.ok(gatesOf(config, "adjacent", 179, 286, 40).includes("G2"));
  assert.ok(gatesOf(config, "core", 179, 286, 40).includes("G2"));
  assert.deepEqual(gatesOf(config, "unrelated", 179, 286, 40), []);
});

test("the relevance weight scales the heat and caps it at 100", () => {
  const sample = features({ vp: 30, vc: 20, climb: 5, acc: 20, points: 150 });
  const base = heatOf(sample, config, 1);
  assert.ok(close(base, 50));
  assert.ok(close(heatOf(sample, config, relevanceWeight("core", config.relevance)), 62.5));
  assert.ok(close(heatOf(sample, config, relevanceWeight("unrelated", config.relevance)), 30));
  assert.equal(
    heatOf(features({ vp: 999, vc: 999, climb: 99, acc: 999, points: 9999 }), config, 1.25),
    100,
  );
});

test("heat levels start at 60, 80 and 92", () => {
  const levels = config.heatLevels;
  assert.equal(heatLevel(59.999, levels), null);
  assert.equal(heatLevel(60, levels), "H1");
  assert.equal(heatLevel(79.999, levels), "H1");
  assert.equal(heatLevel(80, levels), "H2");
  assert.equal(heatLevel(92, levels), "H3");
  assert.equal(heatLevel(100, levels), "H3");
});

test("the activity factor is the board's P75 velocity over 24 an hour, clamped, and 1 on a thin board", () => {
  const activity = config.activity;
  assert.equal(activityFactor([100, 100, 100], activity), 1);
  const board = Array.from({ length: 12 }, (_, index) => (index + 1) * 3);
  // Sorted 3..36; index floor(0.75 * 11) = 8 holds 27.
  assert.ok(close(activityFactor(board, activity), 27 / 24));
  assert.equal(
    activityFactor(
      Array.from({ length: 12 }, () => 1),
      activity,
    ),
    0.5,
  );
  assert.equal(
    activityFactor(
      Array.from({ length: 12 }, () => 500),
      activity,
    ),
    1.5,
  );
});

test("activity scales rates and volume floors, keeps a zero floor and at least one otherwise", () => {
  const busy = scaleByActivity(config, 1.5);
  assert.equal(busy.reference.vpPerHour, 90);
  assert.equal(busy.reference.climbPerWindow, 10);
  assert.equal(busy.gates.burst.minPoints, 135);
  assert.equal(busy.gates.discussion.minComments, 135);
  assert.equal(busy.gates.sustained.minPoints, 330);
  const tiny = parseConfig({
    gates: { burst: { minPoints: 1 }, discussion: { minComments: 0 } },
  }) satisfies HnConfig;
  const quiet = scaleByActivity(tiny, 0.5);
  assert.equal(quiet.gates.burst.minPoints, 1);
  assert.equal(quiet.gates.discussion.minComments, 0);
});

test("the burst gate needs two hot samples in a row, or one at 80, within 24 hours", () => {
  const scoring: Scoring = config;
  const burst = (heats: number[], ageH: number) =>
    scoreStory({
      features: { vp: 60, vc: 40, acc: 40, climb: 10, points: 300, comments: 0, rank: 1, ageH },
      history: { heat: heats, ranks: heats.map(() => 1) },
      scoring,
      relevance: "adjacent",
      productRelease: null,
      productGate: false,
    }).gates.includes("G1");
  assert.ok(burst([], 1));
  assert.ok(burst([], 24));
  assert.ok(!burst([], 24.001));
  const warm = features({ vp: 60, vc: 20, climb: 5, acc: 20, points: 300, rank: 2, ageH: 1 });
  const heat = heatOf(warm, scoring, 1);
  assert.ok(heat >= 60 && heat < 80);
  const twice = (previous: number) =>
    scoreStory({
      features: warm,
      history: { heat: [previous], ranks: [2] },
      scoring,
      relevance: "adjacent",
      productRelease: null,
      productGate: false,
    }).gates.includes("G1");
  assert.ok(twice(60));
  assert.ok(!twice(59.9));
});

test("the product-release gate needs a core nomination, freshness and its own floors", () => {
  const gate = config.productReleases;
  assert.ok(gate !== false);
  const release = (over: Partial<Features>, relevance: Relevance, nominated: boolean) =>
    scoreStory({
      features: features({ points: 52, comments: 28, rank: null, ageH: 1, ...over }),
      history: { heat: [], ranks: [] },
      scoring: config,
      relevance,
      productRelease: { nominated, probeOnly: true },
      productGate: gate,
    });
  const launch = release({}, "core", true);
  assert.equal(launch.productQualified, true);
  assert.deepEqual(launch.gates, []);
  assert.equal(release({}, "core", false).productQualified, false);
  assert.equal(release({}, "adjacent", true).productQualified, false);
  assert.equal(release({ ageH: 12.01 }, "core", true).productQualified, false);
  assert.equal(release({ points: 39 }, "core", true).productQualified, false);
  assert.equal(release({ comments: 9 }, "core", true).productQualified, false);
  const off = scoreStory({
    features: features({ points: 52, comments: 28, rank: null, ageH: 1 }),
    history: { heat: [], ranks: [] },
    scoring: config,
    relevance: "core",
    productRelease: { nominated: true, probeOnly: false },
    productGate: false,
  });
  assert.equal(off.productQualified, false);
});

test("a story seen only below the board has no ordinary gate", () => {
  const below = scoreStory({
    features: {
      vp: 200,
      vc: 100,
      acc: 200,
      climb: 0,
      points: 500,
      comments: 300,
      rank: null,
      ageH: 1,
    },
    history: { heat: [100], ranks: [null] },
    scoring: config,
    relevance: "core",
    productRelease: { nominated: false, probeOnly: true },
    productGate: config.productReleases,
  });
  assert.deepEqual(below.gates, []);
});

test("features over samples unevenly spaced and older than the poll use the real intervals between them", () => {
  const at = Date.UTC(2026, 10, 30, 9, 0);
  const minute = 60_000;
  // Search-API samples: 7, 8 and 11 minutes apart, the newest taken 4 minutes before the poll.
  const samples: Sample[] = [
    { at, rank: 5, points: 100, comments: 10 },
    { at: at + 7 * minute, rank: 4, points: 130, comments: 16 },
    { at: at + 15 * minute, rank: 3, points: 170, comments: 22 },
    { at: at + 26 * minute, rank: 2, points: 240, comments: 35 },
  ];
  const publishedAt = at - 2 * 60 * minute;
  const sampled = sampledFeatures(samples, publishedAt, at + 26 * minute, config);
  assert.ok(sampled !== undefined);
  const { sample } = sampled;
  const vpAt7 = (30 * 60) / 7;
  const vp = (140 * 60) / 26;
  assert.ok(close(sample.vp, vp));
  assert.ok(close(sample.vc, (25 * 60) / 26));
  assert.equal(sample.climb, 3);
  // Acceleration is the change in velocity since the second sample, over the 19 minutes since.
  assert.ok(close(sample.acc, (vp - vpAt7) / (19 / 60)));
  assert.ok(close(sample.ageH, 2 + 26 / 60));
  assert.deepEqual(
    sampled.history.map((one) => one.rank),
    [5, 4, 3],
  );
  // vp 323, vc 58 and acc 208 an hour all clamp to 1; climb 3 of 10 and 240 of 300 points.
  assert.ok(close(heatOf(sample, config, 1), 35 + 25 + 0.3 * 15 + 15 + 0.8 * 10));
  // The series is anchored on the newest sample's own time, which the poll passes, not its own.
  assert.equal(sampledFeatures(samples, publishedAt, at + 30 * minute, config), undefined);
});
