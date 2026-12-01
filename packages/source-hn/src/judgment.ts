import { rubricSchema } from "@tracker/editorial";
import type { Rubric } from "@tracker/editorial";

// A story is judged on the editorial rubric alone, each dimension 0 to 3 against the anchors in the
// prompt. `decide` derives the relevance and the importance from it; the model never chooses
// either.
export const judgmentSchema = rubricSchema;

export type Judgment = Rubric;
