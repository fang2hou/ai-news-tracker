import { ruleVersion } from "@tracker/engine";
import type { DecideInput, RuleRef, Tier, VerdictDraft } from "@tracker/engine";

import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";

const HOUR_MS = 3_600_000;
const REVISION = 1;

export interface DecideThresholds {
  readonly freshHours: number;
}

export function releaseRule(thresholds: DecideThresholds): RuleRef {
  return {
    id: "changelog.release",
    version: ruleVersion(REVISION, { freshHours: thresholds.freshHours }),
  };
}

function tierFor(impact: number): Tier {
  if (impact >= 3) return 3;
  if (impact === 2) return 2;
  return 1;
}

/**
 * A watched release that was seen within `freshHours` of its release date is news: it is sent,
 * at a tier set by its impact. One seen later (the page was added late, or the poll was down)
 * goes on the timeline only. A page that dates no release is taken at its word that the release
 * is new.
 */
export function decideRelease(
  thresholds: DecideThresholds,
  input: DecideInput<Facts, Judgment>,
): VerdictDraft {
  const { publishedAt } = input;
  const { seenAt } = input.facts;
  if (publishedAt !== null && seenAt - publishedAt > thresholds.freshHours * HOUR_MS) {
    return { outcome: "timeline", reasons: ["release.stale"] };
  }
  const impact = input.judgment.impact;
  return {
    outcome: "notify",
    tier: tierFor(impact),
    reasons: [publishedAt === null ? "release.undated" : "release.fresh", `impact.${impact}`],
  };
}
