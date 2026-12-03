import { rubricImportance, rubricRelevance } from "@tracker/editorial";
import { ruleVersion } from "@tracker/engine";
import type { DecideInput, RuleRef, Tier, VerdictDraft } from "@tracker/engine";

import type { SubmissionsConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import { scoresOf, weakestDimension } from "./judgment.ts";
import type { Judgment } from "./judgment.ts";

const REVISION = 2;

export function submissionRule(config: Pick<SubmissionsConfig, "minImportance">): RuleRef {
  return {
    id: "submissions.gate",
    version: ruleVersion(REVISION, { minImportance: config.minImportance }),
  };
}

// The predecessor's mapping from a submission's importance to its alert tier.
function tierFor(importance: number): Tier {
  if (importance >= 4) return 3;
  return importance === 3 ? 2 : 1;
}

/**
 * The predecessor's gate: a submission with no fit for the readers, or whose derived importance is
 * below `minImportance`, is declined and names the dimension that cost it most. Anything else is
 * published and sent at the tier its importance maps to.
 */
export function decideSubmission(
  config: Pick<SubmissionsConfig, "minImportance">,
  input: DecideInput<Facts, Judgment>,
): VerdictDraft {
  const scores = scoresOf(input.judgment);
  const importance = rubricImportance(scores);
  const reasons = [`importance.${importance}`];
  const declined = (gate: string): VerdictDraft => ({
    outcome: "discard",
    reasons: [...reasons, gate, `weakest.${weakestDimension(input.judgment)}`],
  });
  if (rubricRelevance(scores) === "unrelated") return declined("gate.unrelated");
  if (importance < config.minImportance) return declined("gate.below_floor");
  return { outcome: "notify", tier: tierFor(importance), reasons: [...reasons, "gate.passed"] };
}
