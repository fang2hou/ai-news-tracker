import { parse } from "@tracker/kernel";
import { z } from "zod";

import { entrySchema, modelTargetSchema, rereadDeliverySchema } from "../records.ts";
import type { Entry, RereadDelivery } from "../records.ts";
import type { EngineStore } from "../store.ts";

export interface RereadOptions {
  // A target of the deployment's chain, by its `provider/model` name, or null for the chain.
  readonly model: string | null;
  readonly delivery: RereadDelivery;
}

export type RereadResult =
  | { readonly kind: "requested"; readonly entry: Entry }
  // Held by a reader right now: nothing was written. Ask again once it settles.
  | { readonly kind: "reading"; readonly entry: Entry }
  | { readonly kind: "missing" }
  // Another writer changed the entry twice while this one tried: nothing was written.
  | { readonly kind: "conflict" };

const optionsSchema = z.strictObject({
  model: modelTargetSchema.nullable(),
  delivery: rereadDeliverySchema,
}) satisfies z.ZodType<RereadOptions>;

/**
 * Asks for an entry to be read again whatever it rests as, listed, discarded or failed, so that the
 * new result replaces the old one; the engine's read carries the request out. Like a revision it
 * is one compare-and-set on the entry's version: a new revision, so a new reading id, queued and
 * due now, with a full set of attempts. An entry being read is left untouched, so the request
 * can never race a read in flight; a poll's revision that lands first only makes it try again.
 * A listed entry stays listed with its document until the new reading settles.
 */
export async function requestReread(
  store: EngineStore,
  id: string,
  options: RereadOptions,
  at: number,
): Promise<RereadResult> {
  const { model, delivery } = parse(optionsSchema, options, "re-read options");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const stored = await store.getEntry(id);
    if (stored === null) return { kind: "missing" };
    if (stored.status === "reading") return { kind: "reading", entry: stored };
    const revision = stored.revision + 1;
    const next = parse(
      entrySchema,
      {
        ...stored,
        revision,
        status: "queued",
        attempts: 0,
        wakeAt: at,
        updatedAt: at,
        version: stored.version + 1,
        reread: { model, delivery, requestedAt: at, revision },
      },
      "re-read entry",
    );
    if (await store.updateEntry(next)) return { kind: "requested", entry: next };
  }
  return { kind: "conflict" };
}
