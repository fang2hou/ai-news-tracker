import assert from "node:assert/strict";
import { test } from "node:test";

import { rubricImportance, rubricPublishable } from "@tracker/editorial";
import { reasonSchema, verdictDraftSchema } from "@tracker/engine";
import type { VerdictDraft } from "@tracker/engine";

import { parseConfig } from "./config.ts";
import type { HeatLevel } from "./config.ts";
import { decideStory, storyRule } from "./decide.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import { productReleaseFloor } from "./rubric.ts";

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

test("decide: fit 1, or fit below 3 with impact 1, is discarded whatever the importance and heat", () => {
  assert.deepEqual(decide(rubric(1, 3, 3, 3), { level: "H3" }), {
    outcome: "discard",
    reasons: ["importance.1", "heat.h3", "rubric.low_fit"],
  });
  assert.deepEqual(decide(rubric(2, 1, 3, 3), { level: "H3" }), {
    outcome: "discard",
    reasons: ["importance.3", "heat.h3", "rubric.low_impact"],
  });
  assert.ok(sent(decide(rubric(2, 2, 3, 3), { level: "H1" })));
  assert.ok(sent(decide(rubric(3, 1, 2, 3))));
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
  // Even at impact 3 a publishable fit 1 story is neither listed nor sent.
  assert.equal(rubricImportance(rubric(1, 3, 3, 3)), 1);
  assert.equal(decide(rubric(1, 3, 3, 3), { level: "H3" }).outcome, "discard");
});

test("PR 92: a supply-chain compromise or an AI coding tool flaw does qualify", () => {
  for (const scores of [rubric(2, 3, 2, 3), rubric(2, 3, 3, 3)]) {
    assert.ok(rubricPublishable(scores));
    assert.ok(sent(decide(scores)));
  }
});

// Outside the focus with little to act on (fit 2, impact 1), the reasoned essay and the routine
// story were sent under the predecessor and the niche story was listed; all three are now dropped.
test("the predecessor's deep-check stories: the vent and the low-impact ones are dropped, the thin experiment stays on the timeline, the rest are sent", () => {
  const cases: [string, Judgment, VerdictDraft["outcome"]][] = [
    ["an unsupported vent", rubric(2, 1, 1, 0), "discard"],
    ["an evidence-based critique", rubric(2, 2, 2, 3), "notify"],
    ["a thin first-hand experiment", rubric(3, 1, 1, 2), "timeline"],
    ["a first-hand AI coding release note", rubric(3, 1, 2, 3), "notify"],
    ["a reasoned essay with thin support", rubric(2, 1, 2, 1), "discard"],
    ["a material incident", rubric(3, 3, 2, 3), "notify"],
    ["a niche, thin story", rubric(2, 1, 1, 1), "discard"],
    ["a routine but useful story", rubric(2, 1, 2, 2), "discard"],
  ];
  for (const [name, scores, outcome] of cases) {
    assert.equal(decide(scores, { level: "H2" }).outcome, outcome, name);
  }
  const critique = decide(rubric(2, 2, 2, 3), { level: "H2" });
  assert.equal(critique.outcome === "notify" ? critique.tier : null, 2);
});

// Four front-page stories an editor judged by hand, with the scores the anchors are written to give
// them. These are the intended scores, not a model's output: they pin what the derivation and the
// rule do with them at the default thresholds.
test("the reader-stack and scope cases: an out-of-stack language update and one protocol's response are dropped for different reasons; an AI org-design essay, an industry-wide advisory, a web-format pitfall and an agent-first language are sent", () => {
  const cases: [string, Judgment, HeatLevel, number, VerdictDraft["outcome"]][] = [
    ["Zig gets an improved float parser and formatter", rubric(1, 1, 3, 3), "H1", 1, "discard"],
    ["AI adoption is an org design problem", rubric(3, 2, 3, 2), "H1", 4, "notify"],
    [
      "Post-quantum WireGuard v2 and ongoing AI discoveries",
      rubric(2, 1, 3, 3),
      "H2",
      3,
      "discard",
    ],
    [
      "What to make of the NSA advisory to move to post-quantum cryptography",
      rubric(2, 2, 3, 3),
      "H2",
      4,
      "notify",
    ],
    // An image format the web platform uses is in the readers' stack, whatever language reads it.
    ["Take care redacting WebP images", rubric(2, 2, 2, 2), "H1", 3, "notify"],
    // A language built for agent-written code is in the focus, so its impact is weighed by the floor.
    [
      "Truss: a programming language optimized for agent-written software",
      rubric(3, 1, 2, 2),
      "H1",
      2,
      "notify",
    ],
  ];
  for (const [name, scores, level, importance, outcome] of cases) {
    assert.ok(rubricPublishable(scores), name);
    assert.equal(rubricImportance(scores), importance, name);
    assert.equal(decide(scores, { level }).outcome, outcome, name);
  }
  // The WireGuard story is near the line, not far below it: it scores above the Zig story, is held
  // back by its impact alone, and the same content at impact 2 is sent.
  assert.deepEqual(decide(rubric(1, 1, 3, 3), { level: "H1" }).reasons, [
    "importance.1",
    "heat.h1",
    "rubric.low_fit",
  ]);
  assert.deepEqual(decide(rubric(2, 1, 3, 3), { level: "H2" }).reasons, [
    "importance.3",
    "heat.h2",
    "rubric.low_impact",
  ]);
  const wireGuardAtImpact2 = rubric(2, 2, 3, 3);
  assert.equal(rubricImportance(wireGuardAtImpact2), 4);
  assert.ok(sent(decide(wireGuardAtImpact2, { level: "H2" })));
});

test("a severe flaw in a widely deployed runtime is sent outside the readers' languages; one in a niche runtime is not, however hot", () => {
  assert.ok(sent(decide(rubric(2, 3, 2, 3), { level: "H2" })));
  assert.equal(decide(rubric(1, 3, 2, 3), { level: "H3" }).outcome, "discard");
});

test("the rule version carries every threshold", () => {
  const rule = storyRule(push);
  assert.equal(rule.id, "hn.story");
  assert.equal(
    rule.version,
    'r2:{"borderlineImportance":3,"borderlineMinHeatLevel":"H1","minImportance":2}',
  );
  assert.notEqual(storyRule({ ...push, minImportance: 3 }).version, rule.version);
});
