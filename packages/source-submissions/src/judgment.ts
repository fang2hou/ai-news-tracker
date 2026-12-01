import { RUBRIC_DIMENSIONS } from "@tracker/editorial";
import type { Rubric, RubricDimension } from "@tracker/editorial";
import { z } from "zod";

export const MAX_WHY_CHARS = 120;

const dimension = z.strictObject({
  score: z.int().min(0).max(3),
  // One short sentence in the deployment's language: why the piece earned this score.
  why: z.string().min(1).max(MAX_WHY_CHARS),
});

// The editorial rubric with a reason for each score, so a reader sees why a submission was
// published or declined. `decide` derives the importance from the scores alone.
export const judgmentSchema = z.strictObject({
  fit: dimension,
  impact: dimension,
  substance: dimension,
  evidence: dimension,
});

export type Judgment = z.infer<typeof judgmentSchema>;

export function scoresOf(judgment: Judgment): Rubric {
  return {
    fit: judgment.fit.score,
    impact: judgment.impact.score,
    substance: judgment.substance.score,
    evidence: judgment.evidence.score,
  };
}

/**
 * The dimension that cost the piece most: the lowest score, the earlier dimension on a tie. A
 * declined submission is explained by it.
 */
export function weakestDimension(judgment: Judgment): RubricDimension {
  return RUBRIC_DIMENSIONS.reduce((weakest, next) =>
    judgment[next].score < judgment[weakest].score ? next : weakest,
  );
}
