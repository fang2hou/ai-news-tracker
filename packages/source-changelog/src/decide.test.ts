import assert from "node:assert/strict";
import { test } from "node:test";

import { verdictDraftSchema } from "@tracker/engine";
import type { DecideInput } from "@tracker/engine";

import { decideRelease, releaseRule } from "./decide.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";

const HOUR = 3_600_000;
const RELEASED = Date.UTC(2026, 10, 30);
const thresholds = { freshHours: 168 };

function input(
  impact: number,
  seenAfterHours: number | null,
  publishedAt: number | null = RELEASED,
) {
  const facts: Facts = {
    kind: "page",
    product: "claude-code",
    surface: null,
    version: "2.1.333",
    marker: "2.1.333",
    notesRef: "a".repeat(64),
    notesHash: "a".repeat(64),
    seenAt: RELEASED + (seenAfterHours ?? 0) * HOUR,
  };
  return { facts, tags: ["claude-code"], publishedAt, judgment: { impact } } satisfies DecideInput<
    Facts,
    Judgment
  >;
}

test("a fresh release is sent at the tier its impact sets", () => {
  for (const [impact, tier] of [
    [3, 3],
    [2, 2],
    [1, 1],
    [0, 1],
  ] as const) {
    const verdict = decideRelease(thresholds, input(impact, 10));
    assert.deepEqual(verdict, {
      outcome: "notify",
      tier,
      reasons: ["release.fresh", `impact.${impact}`],
    });
    verdictDraftSchema.parse(verdict);
  }
});

test("a release seen exactly at the window is still fresh; one seen later is timeline only", () => {
  assert.equal(decideRelease(thresholds, input(3, 168)).outcome, "notify");
  const stale = decideRelease(thresholds, input(3, 169));
  assert.deepEqual(stale, { outcome: "timeline", reasons: ["release.stale"] });
  verdictDraftSchema.parse(stale);
});

test("an undated release is taken as new", () => {
  assert.deepEqual(decideRelease(thresholds, input(2, 9999, null)), {
    outcome: "notify",
    tier: 2,
    reasons: ["release.undated", "impact.2"],
  });
});

test("the rule version records its revision and threshold", () => {
  assert.deepEqual(releaseRule(thresholds), {
    id: "changelog.release",
    version: 'r1:{"freshHours":168}',
  });
  assert.notEqual(releaseRule({ freshHours: 24 }).version, releaseRule(thresholds).version);
});
