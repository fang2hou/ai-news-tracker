import type { Entry, SourceState } from "@tracker/engine";
import { parse } from "@tracker/kernel";
import { z } from "zod";

// One row per watched page or repository, keyed by its watch name: the release with a figure
// most recently proposed for it, the key of its entry, and the releases recorded before it. The
// watch list caps the partition. Rows written before the key was kept have none. Rows written
// before the earlier releases were kept have no `earlier` until the next poll fills it in.
export const LATEST = "latest";

// How many earlier releases a row keeps for the panel to fall back on when the latest one has
// no document: enough for a run of empty patch releases, such as two "bug fixes" builds in a
// row.
export const EARLIER_LIMIT = 5;

// How many of a watch's most recent releases the poll looks up to fill in `earlier` on a row
// written before it was kept.
export const HEAL_LOOKUPS = 20;

const epochMs = z.int().nonnegative();

const releaseSchema = z.strictObject({
  figure: z.string().min(1),
  key: z.string().min(1).optional(),
  publishedAt: epochMs.nullable(),
  seenAt: epochMs,
});

export const latestSchema = releaseSchema.extend({
  earlier: z
    .array(releaseSchema.required({ key: true }))
    .max(EARLIER_LIMIT)
    .optional(),
});

export type Latest = z.infer<typeof latestSchema>;
export type LatestRelease = z.infer<typeof releaseSchema>;
type Earlier = NonNullable<Latest["earlier"]>[number];

export function readLatest(value: unknown): Latest {
  return parse(latestSchema, value, "changelog latest release");
}

// Newest first by release date, an undated release by when it was seen.
function byRecency(a: LatestRelease, b: LatestRelease): number {
  return (b.publishedAt ?? b.seenAt) - (a.publishedAt ?? a.seenAt);
}

function earlierList(releases: readonly LatestRelease[]): Earlier[] {
  const seen = new Set<string>();
  return releases
    .flatMap(({ figure, key, publishedAt, seenAt }) => {
      if (key === undefined || seen.has(key)) return [];
      seen.add(key);
      return [{ figure, key, publishedAt, seenAt }];
    })
    .toSorted(byRecency)
    .slice(0, EARLIER_LIMIT);
}

function rowValue(latest: LatestRelease, earlier: readonly Earlier[]) {
  const { key, ...rest } = latest;
  return {
    ...rest,
    ...(key === undefined ? {} : { key }),
    earlier,
  };
}

/** Whether the watch's row was written before `earlier` was kept, and so needs it filled in. */
export async function lacksEarlier(state: SourceState, watch: string): Promise<boolean> {
  const row = await state.get(LATEST, watch);
  if (row === null) return false;
  const current = latestSchema.safeParse(row.value).data;
  return current !== undefined && current.earlier === undefined;
}

/**
 * Fills in `earlier` on a row written before it was kept, from the entries of the watch's
 * releases the poll sees (`keys`, most recent first), so the panel can fall back on them without
 * waiting for the next release. A row that already has it is left alone, even when it is empty.
 * When none of the keys has an entry the row is not written, so a later poll tries again rather
 * than marking it done with nothing: an empty `earlier` must mean there was nothing to find.
 * Returns how many earlier releases it recorded, or null when it wrote nothing.
 */
export async function healLatest(
  ctx: {
    readonly state: SourceState;
    readonly entries: { get(key: string): Promise<Entry | null> };
  },
  watch: string,
  keys: readonly string[],
): Promise<number | null> {
  const row = await ctx.state.get(LATEST, watch);
  const current = row === null ? undefined : latestSchema.safeParse(row.value).data;
  if (row === null || current === undefined || current.earlier !== undefined) return null;
  const found: LatestRelease[] = [];
  for (const key of keys.filter((one) => one !== current.key).slice(0, HEAL_LOOKUPS)) {
    const entry = await ctx.entries.get(key);
    if (entry?.figure === null || entry?.figure === undefined) continue;
    found.push({
      figure: entry.figure,
      key,
      publishedAt: entry.publishedAt,
      seenAt: entry.firstSeenAt,
    });
  }
  const earlier = earlierList(found);
  if (earlier.length === 0) return null;
  const written = await ctx.state.put(LATEST, watch, rowValue(current, earlier), {
    ifVersion: row.version,
  });
  return written ? earlier.length : null;
}

/**
 * Records `next` as the watch's latest release, and keeps the one it replaces among the earlier
 * releases. When the recorded one is dated after `next` (a page that publishes dated notes late
 * can propose an older release after a newer one), `next` joins the earlier releases instead.
 */
export async function recordLatest(
  state: SourceState,
  watch: string,
  next: LatestRelease,
): Promise<void> {
  const row = await state.get(LATEST, watch);
  const current = row === null ? null : (latestSchema.safeParse(row.value).data ?? null);
  const before = current?.publishedAt ?? null;
  const earlier = current?.earlier ?? [];
  if (
    current !== null &&
    before !== null &&
    next.publishedAt !== null &&
    next.publishedAt < before
  ) {
    await state.put(LATEST, watch, rowValue(current, earlierList([next, ...earlier])));
    return;
  }
  const kept = (current === null ? earlier : [current, ...earlier]).filter(
    (release) => release.key !== next.key,
  );
  await state.put(LATEST, watch, rowValue(next, earlierList(kept)));
}
