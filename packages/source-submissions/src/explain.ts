import { RUBRIC_DIMENSIONS, rubricImportance } from "@tracker/editorial";
import type { ExplainRow, LocalePack, Verdict } from "@tracker/engine";
import { z } from "zod";

import { judgmentSchema, scoresOf } from "./judgment.ts";
import { DIMENSION_LABELS, EXPLAIN_LABELS, fill } from "./labels.ts";

const inputsSchema = z.object({ judgment: judgmentSchema });
const MAX_IMPORTANCE = 5;

/**
 * The rubric behind a verdict in the locale's words: the editorial score, then each dimension
 * with its score and the reading's reason. A verdict whose inputs hold no rubric has no rows.
 */
export function explainSubmission(input: {
  readonly verdict: Verdict;
  readonly locale: LocalePack;
}): readonly ExplainRow[] {
  const inputs = inputsSchema.safeParse(input.verdict.inputs);
  if (!inputs.success) return [];
  const { judgment } = inputs.data;
  const labels = EXPLAIN_LABELS[input.locale.id];
  const dimensions = DIMENSION_LABELS[input.locale.id];
  const importance = rubricImportance(scoresOf(judgment));
  return [
    {
      label: labels.importance,
      value: fill(labels.importanceValue, { importance }),
      meter: { value: importance, max: MAX_IMPORTANCE },
    },
    ...RUBRIC_DIMENSIONS.map((dimension) => ({
      label: dimensions[dimension],
      value: fill(labels.dimension, {
        score: judgment[dimension].score,
        why: judgment[dimension].why,
      }),
    })),
  ];
}
