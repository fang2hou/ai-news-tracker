import assert from "node:assert/strict";
import { test } from "node:test";

import { profileLines, profileSchema } from "./profile.ts";
import {
  RUBRIC_DIMENSIONS,
  rubricImportance,
  rubricPublishable,
  rubricRelevance,
  rubricSchema,
} from "./rubric.ts";
import type { Rubric } from "./rubric.ts";

const rubric = (fit: number, impact: number, substance: number, evidence: number): Rubric => ({
  fit,
  impact,
  substance,
  evidence,
});

const every: Rubric[] = Array.from({ length: 256 }, (_, code) =>
  rubric(code & 3, (code >> 2) & 3, (code >> 4) & 3, (code >> 6) & 3),
);

test("every rubric derives an importance from 1 to 5, and raising one dimension never lowers it", () => {
  for (const scores of every) {
    const importance = rubricImportance(scores);
    assert.ok(importance >= 1 && importance <= 5);
    for (const dimension of RUBRIC_DIMENSIONS) {
      if (scores[dimension] === 3) continue;
      assert.ok(rubricImportance({ ...scores, [dimension]: scores[dimension] + 1 }) >= importance);
    }
  }
  for (const scores of every.filter((one) => Object.values(one).includes(0))) {
    assert.equal(rubricImportance(scores), 1);
  }
});

test("the importance boundaries: impact + substance - 1, one more first-hand in focus, capped by thin evidence, and 1 at fit 1", () => {
  const boundaries: [Rubric, number][] = [
    [rubric(2, 1, 1, 2), 1],
    [rubric(2, 2, 1, 2), 2],
    [rubric(2, 1, 2, 2), 2],
    [rubric(2, 2, 2, 2), 3],
    [rubric(2, 3, 2, 2), 4],
    [rubric(2, 3, 3, 3), 5],
    [rubric(3, 1, 2, 2), 2],
    [rubric(3, 1, 2, 3), 3],
    [rubric(3, 3, 3, 3), 5],
    [rubric(2, 3, 3, 1), 3],
    [rubric(1, 3, 3, 3), 1],
    [rubric(1, 1, 3, 3), 1],
  ];
  for (const [scores, importance] of boundaries) assert.equal(rubricImportance(scores), importance);
});

test("fit derives the relevance label: 0 unrelated, 1 and 2 adjacent, 3 core", () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((fit) => rubricRelevance(rubric(fit, 2, 2, 2))),
    ["unrelated", "adjacent", "adjacent", "core"],
  );
});

test("a piece stays off the site only with no fit, no impact, nothing new, or thin and unsupported at once", () => {
  for (const scores of every) {
    assert.equal(
      rubricPublishable(scores),
      !(
        scores.fit === 0 ||
        scores.impact === 0 ||
        scores.substance === 0 ||
        (scores.substance === 1 && scores.evidence === 0)
      ),
    );
  }
  for (const kept of [
    rubric(2, 1, 1, 1),
    rubric(2, 2, 2, 0),
    rubric(1, 1, 2, 2),
    rubric(2, 1, 2, 1),
  ]) {
    assert.ok(rubricPublishable(kept) && rubricImportance(kept) < 3);
  }
});

test("the rubric schema takes four whole scores from 0 to 3 and nothing else", () => {
  assert.deepEqual(rubricSchema.parse(rubric(0, 1, 2, 3)), rubric(0, 1, 2, 3));
  for (const bad of [
    { ...rubric(1, 1, 1, 1), fit: 4 },
    { ...rubric(1, 1, 1, 1), impact: 1.5 },
    { ...rubric(1, 1, 1, 1), extra: 1 },
    { fit: 1, impact: 1, substance: 1 },
  ]) {
    assert.equal(rubricSchema.safeParse(bad).success, false);
  }
});

test("the profile has the predecessor's defaults and reads as two prompt lines", () => {
  const profile = profileSchema.parse({});
  assert.deepEqual(profileLines(profile), [
    "Supplied topics: AI engineering; coding agents; model releases; developer tools.",
    "Supplied products: Codex, Claude, GLM, Antigravity.",
  ]);
  assert.deepEqual(profileLines({ ...profile, topics: ["AI"], products: [] }), [
    "Supplied topics: AI.",
    "Supplied products: none.",
  ]);
});
