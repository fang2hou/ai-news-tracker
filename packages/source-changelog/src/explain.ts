import type { ExplainRow, LocaleId, Verdict } from "@tracker/engine";
import { z } from "zod";

import { judgmentSchema } from "./judgment.ts";
import { EXPLAIN_LABELS, RELEASE_REASONS } from "./labels.ts";
import type { ReleaseReason } from "./labels.ts";

const IMPACT_REASON = /^impact\.([0-3])$/u;
const MAX_IMPACT = 3;
const inputsSchema = z.object({ judgment: judgmentSchema });

const isReleaseReason = (reason: string): reason is ReleaseReason =>
  (RELEASE_REASONS as readonly string[]).includes(reason);

// The impact a reason names, or failing that the one the rule read: a stale release's verdict
// names none.
function impactOf(verdict: Verdict): number | null {
  for (const reason of verdict.reasons) {
    const match = IMPACT_REASON.exec(reason);
    if (match?.[1] !== undefined) return Number(match[1]);
  }
  return inputsSchema.safeParse(verdict.inputs).data?.judgment.impact ?? null;
}

/**
 * Why a release was selected, in the locale's words: what made it news and how much it
 * changes. A reason or an input this rule does not know (one an older rule stored) is left out.
 */
export function explainRelease(input: {
  readonly verdict: Verdict;
  readonly locale: { readonly id: LocaleId };
}): readonly ExplainRow[] {
  const labels = EXPLAIN_LABELS[input.locale.id];
  const rows: ExplainRow[] = [];
  const reason = input.verdict.reasons.find(isReleaseReason);
  if (reason !== undefined) rows.push({ label: labels.reason, value: labels.reasons[reason] });
  const impact = impactOf(input.verdict);
  if (impact !== null) {
    rows.push({
      label: labels.impact,
      value: labels.impactValue.replace("{impact}", String(impact)),
      meter: { value: impact, max: MAX_IMPACT },
    });
  }
  return rows;
}
