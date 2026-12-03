import { rubricImportance, rubricPublishable } from "@tracker/editorial";
import { ruleVersion } from "@tracker/engine";
import type { DecideInput, RuleRef, Tier, VerdictDraft } from "@tracker/engine";

import { HEAT_LEVELS } from "./config.ts";
import type { HeatLevel, HnConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import { productReleaseFloor } from "./rubric.ts";

const REVISION = 2;

export type DecideThresholds = HnConfig["push"];

export function storyRule(thresholds: DecideThresholds): RuleRef {
  return {
    id: "hn.story",
    version: ruleVersion(REVISION, {
      minImportance: thresholds.minImportance,
      borderlineImportance: thresholds.borderlineImportance,
      borderlineMinHeatLevel: thresholds.borderlineMinHeatLevel,
    }),
  };
}

const levelRank = (level: HeatLevel): number => HEAT_LEVELS.indexOf(level) + 1;

function tierFor(level: HeatLevel | null): Tier {
  if (level === "H3") return 3;
  if (level === "H2") return 2;
  return 1;
}

/**
 * A story is sent when its derived importance reaches `minImportance`, or `borderlineImportance`
 * while it ran at least `borderlineMinHeatLevel` hot; otherwise it goes on the timeline. A story
 * that qualified through the product-release gate alone also needs fit 3 and at least 2 in
 * impact, substance and evidence. The tier is the heat level it qualified at. A rubric that finds
 * nothing worth publishing is discarded, although `read` already returns `nothing` for it. So is a
 * story with little bearing on the readers' work (fit 1), and one outside their focus (fit below 3)
 * with little to act on (impact 1), whatever its importance: neither is listed or sent, and the
 * verdict keeps the importance, so a near miss reads apart from a piece outside the readers'
 * stack.
 */
export function decideStory(
  thresholds: DecideThresholds,
  input: DecideInput<Facts, Judgment>,
): VerdictDraft {
  const rubric = input.judgment;
  const { level } = input.facts;
  if (!rubricPublishable(rubric)) {
    return { outcome: "discard", reasons: ["rubric.not_publishable"] };
  }
  const importance = rubricImportance(rubric);
  const reasons = [
    `importance.${importance}`,
    `heat.${level === null ? "none" : level.toLowerCase()}`,
  ];
  if (rubric.fit === 1) return { outcome: "discard", reasons: [...reasons, "rubric.low_fit"] };
  if (rubric.fit < 3 && rubric.impact === 1) {
    return { outcome: "discard", reasons: [...reasons, "rubric.low_impact"] };
  }
  if (
    input.facts.productRelease &&
    input.facts.gates.length === 0 &&
    !productReleaseFloor(rubric)
  ) {
    return { outcome: "timeline", reasons: [...reasons, "product_release.below_floor"] };
  }
  if (importance >= thresholds.minImportance) {
    return { outcome: "notify", tier: tierFor(level), reasons: [...reasons, "push.importance"] };
  }
  if (
    importance >= thresholds.borderlineImportance &&
    level !== null &&
    levelRank(level) >= levelRank(thresholds.borderlineMinHeatLevel)
  ) {
    return { outcome: "notify", tier: tierFor(level), reasons: [...reasons, "push.borderline"] };
  }
  return { outcome: "timeline", reasons: [...reasons, "push.below_floor"] };
}
