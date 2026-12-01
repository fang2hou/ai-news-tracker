import { hashSchema, slugSchema } from "@tracker/engine";
import { z } from "zod";

// What an entry records about one release. GitHub releases will join this as a second `kind`.
export const factsSchema = z.strictObject({
  kind: z.literal("page"),
  product: slugSchema,
  surface: z.string().min(1).nullable(),
  version: z.string().min(1).nullable(),
  // The release's identity on its page: its version, its anchor, or its label.
  marker: z.string().min(1),
  // The blob that holds the normalized notes, and their SHA-256.
  notesRef: z.string().min(1),
  notesHash: hashSchema,
  // When the poll first proposed the release. `decide` measures freshness from it, and a
  // revision keeps it.
  seenAt: z.number().int().nonnegative(),
});

export type Facts = z.infer<typeof factsSchema>;
