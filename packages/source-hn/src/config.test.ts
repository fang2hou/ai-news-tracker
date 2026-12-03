import assert from "node:assert/strict";
import { test } from "node:test";

import { isAppError } from "@tracker/kernel";

import { parseConfig } from "./config.ts";
import type { HnOptions } from "./config.ts";
import { hn } from "./index.ts";

test("hn({}) is a working source with the predecessor's defaults", () => {
  const source = hn({});
  assert.equal(source.id, "hn");
  assert.equal(source.pollEveryMinutes, 5);
  assert.equal(source.rule.id, "hn.story");
  assert.equal(typeof source.poll, "function");
  assert.deepEqual(parseConfig({}), {
    icon: null,
    pollEveryMinutes: 5,
    top: 30,
    followLimit: 100,
    bulk: { maxStaleMinutes: 20 },
    fetchConcurrency: 6,
    windowMinutes: 30,
    sampleRetentionHours: 72,
    activity: { baselineVpPerHour: 24, minFactor: 0.5, maxFactor: 1.5, minSamples: 10 },
    heatWeights: { vp: 0.35, vc: 0.25, climb: 0.15, acc: 0.15, points: 0.1 },
    heatLevels: { h1: 60, h2: 80, h3: 92 },
    gates: {
      burst: {
        consecutiveSamples: 2,
        heat: 60,
        singleSampleHeat: 80,
        minPoints: 90,
        maxAgeHours: 24,
      },
      discussion: { vcPercentile: 0.8, minComments: 90 },
      sustained: { consecutiveSamples: 6, maxRank: 10, minPoints: 225, maxAgeHours: 24 },
    },
    reference: { vpPerHour: 60, vcPerHour: 40, climbPerWindow: 10, accPerHour: 40, points: 300 },
    relevance: {
      coreWeight: 1.25,
      unrelatedWeight: 0.6,
      maxBatch: 10,
      timeoutMs: 60_000,
      blockUnrelated: true,
    },
    productReleases: {
      minPoints: 40,
      minComments: 10,
      maxAgeHours: 12,
    },
    refresh: { minNewComments: 20, maxAgeHours: 24, intervalMinutes: 180 },
    push: { minImportance: 2, borderlineImportance: 3, borderlineMinHeatLevel: "H1" },
    read: {
      evidenceChars: 36_000,
      maxComments: 16,
      commentRequests: 60,
      pageBytes: 1_048_576,
      pageTimeoutMs: 10_000,
    },
    profile: {
      readers:
        "software and machine learning engineers who are passionate about AI and use it in their daily development",
      topics: ["AI engineering", "coding agents", "model releases", "developer tools"],
      products: ["Codex", "Claude", "GLM", "Antigravity"],
    },
  });
});

test("a deployment overrides only what it names", () => {
  const config = parseConfig({
    top: 20,
    gates: { burst: { minPoints: 80 } },
    productReleases: false,
    push: { minImportance: 3 },
  });
  assert.equal(config.top, 20);
  assert.equal(config.gates.burst.minPoints, 80);
  assert.equal(config.gates.burst.heat, 60);
  assert.equal(config.gates.sustained.minPoints, 225);
  assert.equal(config.productReleases, false);
  assert.equal(config.push.minImportance, 3);
  assert.equal(config.push.borderlineImportance, 3);
  assert.notEqual(hn({ push: { minImportance: 3 } }).rule.version, hn({}).rule.version);
});

test("the pulse threshold is the floor of heat level H1 and moves with it, apart from the push rule", () => {
  assert.equal(hn({}).pulseThreshold, 60);
  assert.equal(hn({ heatLevels: { h1: 50, h2: 75, h3: 90 } }).pulseThreshold, 50);
  assert.equal(
    hn({ push: { borderlineMinHeatLevel: "H2" }, gates: { burst: { heat: 70 } } }).pulseThreshold,
    60,
  );
});

test("an invalid configuration fails at startup with invalid_config", () => {
  const invalid: unknown[] = [
    { heatWeights: { vp: 0.5 } },
    { heatLevels: { h1: 90 } },
    { activity: { minFactor: 2 } },
    { relevance: { coreWeight: 0.5 } },
    { top: 0 },
    { push: { borderlineMinHeatLevel: "H4" } },
    { productReleases: { scanPerPoll: 10 } },
    { followLimit: 101 },
    { bulk: { maxStaleMinutes: 0 } },
    { bulk: true },
    { profile: { topics: [] } },
    { profile: { readers: "" } },
    { unknownOption: true },
    // The rotation over stories off the board and the scan's window are gone, with their options.
    { trackLimit: 60 },
    { productReleases: { scanDepth: 150 } },
    { icon: "https://news.ycombinator.com/favicon.ico" },
    { icon: "/assets/../icons/y.svg" },
  ];
  for (const options of invalid) {
    assert.throws(
      () => hn(options as HnOptions),
      (error) => isAppError(error) && error.code === "invalid_config",
      JSON.stringify(options),
    );
  }
});

test("the source names itself for the timeline filter and explains its verdicts", () => {
  const source = hn({ icon: "/assets/icons/ycombinator.svg" });
  assert.deepEqual(source.title, { en: "Community", ja: "コミュニティ", "zh-CN": "社区" });
  assert.equal(typeof source.explain, "function");
});
