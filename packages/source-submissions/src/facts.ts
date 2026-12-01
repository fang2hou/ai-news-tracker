import { identitySchema } from "@tracker/engine";
import { z } from "zod";

// A note holds a reason to read the page or an excerpt of it, which a reading falls back to when
// the page cannot be read.
export const MAX_NOTE_CHARS = 4000;

export const factsSchema = z.strictObject({
  note: z.string().min(1).max(MAX_NOTE_CHARS).nullable(),
  // Who submitted it, when the platform knew. Only the name is ever shown.
  submitter: identitySchema.nullable(),
});

export type Facts = z.infer<typeof factsSchema>;
