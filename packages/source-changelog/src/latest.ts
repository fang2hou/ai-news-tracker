import type { SourceState } from "@tracker/engine";
import { parse } from "@tracker/kernel";
import { z } from "zod";

// One row per watched page or repository, keyed by its watch name: the release with a figure
// most recently proposed for it, and the key of its entry. The watch list caps the partition.
// Rows written before the key was kept have none.
export const LATEST = "latest";

const epochMs = z.int().nonnegative();

export const latestSchema = z.strictObject({
  figure: z.string().min(1),
  key: z.string().min(1).optional(),
  publishedAt: epochMs.nullable(),
  seenAt: epochMs,
});

export type Latest = z.infer<typeof latestSchema>;

export function readLatest(value: unknown): Latest {
  return parse(latestSchema, value, "changelog latest release");
}

/**
 * Records `next` as the watch's latest release, unless the one already recorded is dated after
 * it: a page that publishes dated notes late can propose an older release after a newer one.
 */
export async function recordLatest(state: SourceState, watch: string, next: Latest): Promise<void> {
  const row = await state.get(LATEST, watch);
  const before =
    row === null ? null : (latestSchema.safeParse(row.value).data?.publishedAt ?? null);
  if (before !== null && next.publishedAt !== null && next.publishedAt < before) return;
  const { key, ...rest } = next;
  await state.put(LATEST, watch, key === undefined ? rest : { ...rest, key });
}
