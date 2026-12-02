import type { ExplainRow, LocaleId, Verdict } from "@tracker/engine";

import { DECISION_REASONS, EXPLAIN_LABELS, HEAT_REASONS } from "./labels.ts";
import type { DecisionReason, HeatReason } from "./labels.ts";

const IMPORTANCE_REASON = /^importance\.([1-5])$/u;
const MAX_IMPORTANCE = 5;

const isHeat = (reason: string): reason is HeatReason =>
  (HEAT_REASONS as readonly string[]).includes(reason);
const isDecision = (reason: string): reason is DecisionReason =>
  (DECISION_REASONS as readonly string[]).includes(reason);

/**
 * Why a story was selected, in the locale's words: its editorial score, how hot it ran, and
 * which rule placed it. Each row comes from a reason the rule recorded; a reason this rule does
 * not know (one an older rule stored) is left out.
 */
export function explainStory(input: {
  readonly verdict: Verdict;
  readonly locale: { readonly id: LocaleId };
}): readonly ExplainRow[] {
  const labels = EXPLAIN_LABELS[input.locale.id];
  const { reasons } = input.verdict;
  const rows: ExplainRow[] = [];
  const importance = reasons
    .map((reason) => IMPORTANCE_REASON.exec(reason)?.[1])
    .find((value) => value !== undefined);
  if (importance !== undefined) {
    rows.push({
      label: labels.importance,
      value: labels.importanceValue.replace("{importance}", importance),
      meter: { value: Number(importance), max: MAX_IMPORTANCE },
    });
  }
  const heat = reasons.find(isHeat);
  if (heat !== undefined) rows.push({ label: labels.heat, value: labels.heatLevels[heat] });
  const decision = reasons.find(isDecision);
  if (decision !== undefined) {
    rows.push({ label: labels.decision, value: labels.decisions[decision] });
  }
  return rows;
}
