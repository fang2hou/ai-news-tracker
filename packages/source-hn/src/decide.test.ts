import assert from "node:assert/strict";
import { test } from "node:test";

import { reasonSchema, verdictDraftSchema } from "@tracker/engine";
import type { VerdictDraft } from "@tracker/engine";

import { parseConfig } from "./config.ts";
import type { HeatLevel } from "./config.ts";
import { decideStory, storyRule } from "./decide.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import {
  productReleaseFloor,
  rubricImportance,
  rubricPublishable,
  rubricRelevance,
} from "./rubric.ts";

const push = parseConfig({}).push;
const rubric = (fit: number, impact: number, substance: number, evidence: number): Judgment => ({
  fit,
  impact,
  substance,
  evidence,
});

function facts(over: Partial<Facts> = {}): Facts {
  return {
    storyId: 1,
    heat: 70,
    level: "H1",
    relevance: "adjacent",
    gates: ["G2"],
    productRelease: false,
    points: 100,
    comments: 100,
    qualifiedAt: 0,
    ...over,
  };
}

function decide(judgment: Judgment, over: Partial<Facts> = {}, thresholds = push): VerdictDraft {
  const draft = decideStory(thresholds, {
    facts: facts(over),
    tags: [],
    publishedAt: 0,
    judgment,
  });
  verdictDraftSchema.parse(draft);
  for (const reason of draft.reasons) reasonSchema.parse(reason);
  return draft;
}

const sent = (draft: VerdictDraft): boolean => draft.outcome === "notify";
// A story that qualified through the product-release gate alone, as PR 91's fixture scores it.
const productOnly: Partial<Facts> = {
  gates: [],
  productRelease: true,
  level: null,
  relevance: "core",
};

const every: Judgment[] = Array.from({ length: 256 }, (_, code) =>
  rubric(code & 3, (code >> 2) & 3, (code >> 4) & 3, (code >> 6) & 3),
);

test("every rubric derives an importance from 1 to 5, and raising one dimension never lowers it", () => {
  for (const scores of every) {
    const importance = rubricImportance(scores);
    assert.ok(importance >= 1 && importance <= 5);
    for (const dimension of ["fit", "impact", "substance", "evidence"] as const) {
      if (scores[dimension] === 3) continue;
      assert.ok(rubricImportance({ ...scores, [dimension]: scores[dimension] + 1 }) >= importance);
    }
  }
  for (const scores of every.filter((one) => Object.values(one).includes(0))) {
    assert.equal(rubricImportance(scores), 1);
  }
});

test("the importance boundaries: impact + substance - 1, one more first-hand in focus, capped by thin evidence and passing fit", () => {
  const boundaries: [Judgment, number][] = [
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
    [rubric(1, 3, 3, 3), 2],
  ];
  for (const [scores, importance] of boundaries) assert.equal(rubricImportance(scores), importance);
});

test("fit derives the relevance label: 0 unrelated, 1 and 2 adjacent, 3 core", () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((fit) => rubricRelevance(rubric(fit, 2, 2, 2))),
    ["unrelated", "adjacent", "adjacent", "core"],
  );
});

test("a story stays off the site only with no fit, no impact, nothing new, or thin and unsupported at once", () => {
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

test("decide: importance at the floor notifies at the tier of the heat level", () => {
  const tiers: [HeatLevel | null, number][] = [
    ["H3", 3],
    ["H2", 2],
    ["H1", 1],
    [null, 1],
  ];
  for (const [level, tier] of tiers) {
    const draft = decide(rubric(2, 2, 2, 3), { level });
    assert.deepEqual(draft, {
      outcome: "notify",
      tier,
      reasons: [
        "importance.3",
        `heat.${level === null ? "none" : level.toLowerCase()}`,
        "push.importance",
      ],
    });
  }
});

test("decide: below the floor goes on the timeline", () => {
  assert.deepEqual(decide(rubric(3, 1, 1, 2)), {
    outcome: "timeline",
    reasons: ["importance.1", "heat.h1", "push.below_floor"],
  });
});

test("decide: the borderline rule sends a story hot enough when the floor is above it", () => {
  const strict = parseConfig({
    push: { minImportance: 4, borderlineImportance: 3, borderlineMinHeatLevel: "H2" },
  }).push;
  assert.deepEqual(decide(rubric(2, 2, 2, 2), { level: "H2" }, strict), {
    outcome: "notify",
    tier: 2,
    reasons: ["importance.3", "heat.h2", "push.borderline"],
  });
  assert.equal(decide(rubric(2, 2, 2, 2), { level: "H1" }, strict).outcome, "timeline");
  assert.equal(decide(rubric(2, 2, 2, 2), { level: null }, strict).outcome, "timeline");
  assert.equal(decide(rubric(2, 2, 1, 2), { level: "H3" }, strict).outcome, "timeline");
});

test("decide: a rubric with nothing worth publishing is discarded", () => {
  assert.deepEqual(decide(rubric(2, 1, 1, 0)), {
    outcome: "discard",
    reasons: ["rubric.not_publishable"],
  });
});

test("decide: a product release that cleared no engagement gate needs fit 3 and 2 elsewhere", () => {
  assert.ok(productReleaseFloor(rubric(3, 2, 2, 2)));
  assert.deepEqual(decide(rubric(3, 2, 3, 1), productOnly), {
    outcome: "timeline",
    reasons: ["importance.3", "heat.none", "product_release.below_floor"],
  });
  // The same scores through an engagement gate meet only the ordinary floor.
  assert.ok(sent(decide(rubric(3, 2, 3, 1), { ...productOnly, gates: ["G1"] })));
});

test("PR 91: a first-party product launch can send, while a cosmetic change and generic marketing cannot", () => {
  assert.ok(sent(decide(rubric(3, 3, 3, 3), productOnly)));
  assert.equal(decide(rubric(3, 1, 1, 3), productOnly).outcome, "timeline");
  assert.equal(decide(rubric(3, 1, 0, 1), productOnly).outcome, "discard");
  assert.equal(decide(rubric(3, 2, 3, 1), productOnly).outcome, "timeline");
  assert.equal(decide(rubric(2, 3, 3, 3), productOnly).outcome, "timeline");
});

test("PR 92: a frontier lab's concrete first-party standard qualifies, at the weakest scores the anchors allow and with no heat level", () => {
  for (const scores of [rubric(2, 2, 2, 2), rubric(3, 2, 3, 3)]) {
    assert.ok(sent(decide(scores)));
    assert.ok(sent(decide(scores, { level: null })));
  }
  // A generic lab post stays on the timeline; promotion is not published at all.
  assert.equal(decide(rubric(3, 1, 1, 2)).outcome, "timeline");
  assert.ok(rubricPublishable(rubric(3, 1, 1, 2)));
  assert.equal(decide(rubric(3, 1, 0, 0)).outcome, "discard");
});

test("PR 92: a hardware or physical-access exploit with no bearing on AI software work does not qualify", () => {
  const exploit = rubric(1, 0, 3, 3);
  assert.equal(rubricImportance(exploit), 1);
  assert.equal(rubricPublishable(exploit), false);
  assert.equal(decide(exploit, { level: "H3" }).outcome, "discard");
  // The anchors must score it impact 0: the derivation alone would send a substantive fit 1 piece.
  assert.equal(rubricImportance(rubric(1, 3, 3, 3)), push.minImportance);
  assert.ok(sent(decide(rubric(1, 3, 3, 3))));
});

test("PR 92: a supply-chain compromise or an AI coding tool flaw does qualify", () => {
  for (const scores of [rubric(2, 3, 2, 3), rubric(2, 3, 3, 3)]) {
    assert.ok(rubricPublishable(scores));
    assert.ok(sent(decide(scores)));
  }
});

test("the predecessor's deep-check stories: the vent is dropped, the thin experiment stays on the timeline, the rest are sent", () => {
  const cases: [string, Judgment, VerdictDraft["outcome"]][] = [
    ["an unsupported vent", rubric(2, 1, 1, 0), "discard"],
    ["an evidence-based critique", rubric(2, 2, 2, 3), "notify"],
    ["a thin first-hand experiment", rubric(3, 1, 1, 2), "timeline"],
    ["a first-hand AI coding release note", rubric(3, 1, 2, 3), "notify"],
    ["a reasoned essay with thin support", rubric(2, 1, 2, 1), "notify"],
    ["a material incident", rubric(3, 3, 2, 3), "notify"],
    ["a niche, thin story", rubric(2, 1, 1, 1), "timeline"],
    ["a routine but useful story", rubric(2, 1, 2, 2), "notify"],
  ];
  for (const [name, scores, outcome] of cases) {
    assert.equal(decide(scores, { level: "H2" }).outcome, outcome, name);
  }
  const critique = decide(rubric(2, 2, 2, 3), { level: "H2" });
  assert.equal(critique.outcome === "notify" ? critique.tier : null, 2);
});

test("the rule version carries every threshold", () => {
  const rule = storyRule(push);
  assert.equal(rule.id, "hn.story");
  assert.equal(
    rule.version,
    'r1:{"borderlineImportance":3,"borderlineMinHeatLevel":"H1","minImportance":2}',
  );
  assert.notEqual(storyRule({ ...push, minImportance: 3 }).version, rule.version);
});
