import { z } from "zod";

const score = z.int().min(0).max(3);

// The editorial rubric the model scores a story on, each dimension 0 to 3 against the anchors in
// the prompt: fit to the readers, practical impact, new substance, and evidence in proportion to
// the claims. `decide` derives the relevance and the importance from it; the model never chooses
// either.
export const judgmentSchema = z.strictObject({
  fit: score,
  impact: score,
  substance: score,
  evidence: score,
});

export type Judgment = z.infer<typeof judgmentSchema>;
