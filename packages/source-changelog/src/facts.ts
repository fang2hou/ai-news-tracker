import { hashSchema, slugSchema } from "@tracker/engine";
import { z } from "zod";

// The same for a release wherever it was collected.
const stored = {
  version: z.string().min(1).nullable(),
  // The blob that holds the normalized notes, and their SHA-256.
  notesRef: z.string().min(1),
  notesHash: hashSchema,
  // When the poll first proposed the release. `decide` measures freshness from it, and a
  // revision keeps it.
  seenAt: z.number().int().nonnegative(),
  // Present when the release was proposed by the first poll of its surface or repository. It
  // was already out before anything was watching, so `decide` lists it without notifying.
  // Optional because entries stored before the flag existed do not carry it.
  coldStart: z.literal(true).exactOptional(),
};

const pageFactsSchema = z.strictObject({
  kind: z.literal("page"),
  product: slugSchema,
  surface: z.string().min(1).nullable(),
  // The release's identity on its page: its version, its anchor, or its label.
  marker: z.string().min(1),
  ...stored,
});

const githubFactsSchema = z.strictObject({
  kind: z.literal("github"),
  // `owner/name` in lower case.
  repo: z.string().min(3),
  // The release's identity in the repository: its tag, or its version in a changelog file.
  tag: z.string().min(1),
  ...stored,
});

// What an entry records about one release, by how it was collected.
export const factsSchema = z.discriminatedUnion("kind", [pageFactsSchema, githubFactsSchema]);

export type Facts = z.infer<typeof factsSchema>;

type Stored = "notesRef" | "notesHash" | "seenAt" | "coldStart";

// The part of the facts a collector knows before the notes are stored.
export type Identity =
  | Omit<z.infer<typeof pageFactsSchema>, Stored>
  | Omit<z.infer<typeof githubFactsSchema>, Stored>;
