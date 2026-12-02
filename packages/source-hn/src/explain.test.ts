import assert from "node:assert/strict";
import { test } from "node:test";

import type { LocaleId, Verdict } from "@tracker/engine";
import { fakeHash } from "@tracker/engine/testing";

import { decideStory } from "./decide.ts";
import { parseConfig } from "./config.ts";
import { explainStory } from "./explain.ts";
import { DECISION_REASONS, EXPLAIN_LABELS, HEAT_REASONS } from "./labels.ts";

function verdict(reasons: readonly string[]): Verdict {
  return {
    entryId: fakeHash("entry"),
    seq: 1,
    revision: 1,
    readingId: fakeHash("reading"),
    rule: { id: "hn.story", version: "r1" },
    inputs: {},
    outcome: "timeline",
    tier: null,
    reasons,
    createdAt: 0,
  };
}

const explain = (id: LocaleId, reasons: readonly string[]) =>
  explainStory({ verdict: verdict(reasons), locale: { id } });

test("a pushed story is explained by its score, its heat and the rule that sent it", () => {
  const reasons = ["importance.4", "heat.h2", "push.importance"];
  assert.deepEqual(explain("ja", reasons), [
    { label: "内容の評価", value: "4 / 5", meter: { value: 4, max: 5 } },
    { label: "勢い", value: "強い" },
    { label: "判断", value: "内容の評価が通知の基準に達した" },
  ]);
  assert.deepEqual(explain("zh-CN", reasons), [
    { label: "内容评分", value: "4 / 5", meter: { value: 4, max: 5 } },
    { label: "热度", value: "很高" },
    { label: "判定", value: "内容评分达到推送标准" },
  ]);
  assert.deepEqual(explain("en", ["importance.3", "heat.none", "product_release.below_floor"]), [
    { label: "Editorial score", value: "3 / 5", meter: { value: 3, max: 5 } },
    { label: "Heat", value: "Below the heat levels" },
    {
      label: "Decision",
      value: "Found as a product release but below the bar for one, so on the timeline only",
    },
  ]);
});

test("every reason the rule emits has a row, and unknown reasons are left out", () => {
  const thresholds = parseConfig({}).push;
  const facts = {
    storyId: 1,
    heat: 85,
    level: "H2" as const,
    relevance: "core" as const,
    gates: ["G1" as const],
    productRelease: false,
    points: 100,
    comments: 50,
    qualifiedAt: 0,
  };
  const judgment = { fit: 3, impact: 2, substance: 2, evidence: 2 };
  const draft = decideStory(thresholds, { facts, tags: [], publishedAt: null, judgment });
  assert.equal(explain("ja", draft.reasons).length, draft.reasons.length);
  assert.deepEqual(explain("en", ["something.else", "importance.9"]), []);
});

test("Japanese says 勢い for heat, and every locale labels every level and decision", () => {
  for (const labels of Object.values(EXPLAIN_LABELS)) {
    for (const reason of HEAT_REASONS) assert.ok(labels.heatLevels[reason].trim() !== "");
    for (const reason of DECISION_REASONS) assert.ok(labels.decisions[reason].trim() !== "");
  }
  assert.equal(EXPLAIN_LABELS.ja.heat, "勢い");
  assert.ok(!JSON.stringify(EXPLAIN_LABELS.ja).includes("熱"));
});
