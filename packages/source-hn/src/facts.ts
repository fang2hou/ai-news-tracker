import { RELEVANCE } from "@tracker/editorial";
import { z } from "zod";

import { HEAT_LEVELS } from "./config.ts";

const count = z.int().nonnegative();

// What an entry records about a story: how hot it ran when it qualified, raised by later polls
// while the story is young (see raise.ts). Facts only ever go up, so a later reading is judged
// against the hottest the story has run.
export const factsSchema = z.strictObject({
  storyId: z.int().positive(),
  // The weighted heat and its level at the sample that qualified the story.
  heat: z.number().min(0).max(100),
  level: z.enum(HEAT_LEVELS).nullable(),
  // The title screen's label; null only when the block on unjudged stories is off.
  relevance: z.enum(RELEVANCE).nullable(),
  gates: z.array(z.enum(["G1", "G2", "G3"])),
  // The story qualified through the product-release gate and no engagement gate.
  productRelease: z.boolean(),
  points: count,
  comments: count,
  qualifiedAt: count,
});

export type Facts = z.infer<typeof factsSchema>;
