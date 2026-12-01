import { z } from "zod";

// What `decide` reads from a reading: how much the release changes ordinary use, from 0 (no
// meaningful change) to 3 (a breaking change or a major workflow shift).
export const judgmentSchema = z.strictObject({
  impact: z.int().min(0).max(3),
});

export type Judgment = z.infer<typeof judgmentSchema>;
