import { AppError } from "@tracker/kernel";
import { z } from "zod";

import type { Ordering, Release } from "./parsers/index.ts";

/**
 * The high-water mark of one product surface: the newest release already accounted for. A
 * release is new only when it lies above the mark, so a release that drops off the page and
 * comes back is never new again, and the state stays the same size however long the page grows.
 */
export type Mark =
  | { readonly kind: "version"; readonly version: string }
  // A date alone cannot tell apart two entries of the same day, so the anchors seen on the
  // newest date are kept with it.
  | { readonly kind: "date"; readonly day: number; readonly markers: readonly string[] }
  | { readonly kind: "position"; readonly marker: string };

export const markSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("version"), version: z.string().min(1) }),
  z.object({
    kind: z.literal("date"),
    day: z.number().int().nonnegative(),
    markers: z.array(z.string().min(1)),
  }),
  z.object({ kind: z.literal("position"), marker: z.string().min(1) }),
]) satisfies z.ZodType<Mark>;

export interface SurfaceDiff {
  // Releases above the previous mark, oldest first.
  readonly fresh: readonly Release[];
  // Releases at or below the previous mark, in page order: candidates for a notes revision.
  readonly known: readonly Release[];
  // The known release the previous mark names, when the page still shows it.
  readonly atMark: Release | null;
  readonly next: Mark;
}

const STABLE_VERSION = /^\d+(?:\.\d+){1,2}$/u;

export function compareVersions(left: string, right: string): number {
  return left.localeCompare(right, "en", { numeric: true });
}

// On a first look only the newest release is proposed, and only when the page dates it: an
// undated newest release may be years old.
function coldStart(newest: Release | undefined): readonly Release[] {
  return newest !== undefined && newest.publishedAt !== null ? [newest] : [];
}

function byVersion(releases: readonly Release[], previous: Mark | null): SurfaceDiff {
  const unique = new Map<string, Release & { readonly version: string }>();
  for (const release of releases) {
    const { version } = release;
    if (version === null || !STABLE_VERSION.test(version) || unique.has(version)) continue;
    unique.set(version, { ...release, version, marker: version });
  }
  const ordered = [...unique.values()].toSorted((a, b) => compareVersions(b.version, a.version));
  const newest = ordered[0];
  if (newest === undefined) {
    throw new AppError("invalid_response", "The page lists no release with a stable version");
  }
  if (previous?.kind !== "version") {
    return {
      fresh: coldStart(newest),
      known: [],
      atMark: null,
      next: { kind: "version", version: newest.version },
    };
  }
  const above = (release: { readonly version: string }): boolean =>
    compareVersions(release.version, previous.version) > 0;
  return {
    fresh: ordered.filter(above).toReversed(),
    known: ordered.filter((release) => !above(release)),
    atMark: ordered.find((release) => release.version === previous.version) ?? null,
    next: above(newest) ? { kind: "version", version: newest.version } : previous,
  };
}

function byDate(releases: readonly Release[], previous: Mark | null): SurfaceDiff {
  const dated = releases.filter(
    (release): release is Release & { readonly publishedAt: number } =>
      release.publishedAt !== null,
  );
  const newestDay = Math.max(...dated.map((release) => release.publishedAt));
  const newest = dated.find((release) => release.publishedAt === newestDay);
  if (newest === undefined) {
    throw new AppError("invalid_response", "The page lists no dated release");
  }
  const onDay = (day: number): string[] =>
    dated.filter((release) => release.publishedAt === day).map((release) => release.marker);
  if (previous?.kind !== "date") {
    return {
      fresh: coldStart(newest),
      known: [],
      atMark: null,
      next: { kind: "date", day: newestDay, markers: onDay(newestDay) },
    };
  }
  const seen = new Set(previous.markers);
  const above = (release: Release & { readonly publishedAt: number }): boolean =>
    release.publishedAt > previous.day ||
    (release.publishedAt === previous.day && !seen.has(release.marker));
  const day = Math.max(previous.day, newestDay);
  const markers = new Set([...(day === previous.day ? previous.markers : []), ...onDay(day)]);
  return {
    fresh: dated.filter(above).toReversed(),
    known: dated.filter((release) => !above(release)),
    atMark: null,
    next: { kind: "date", day, markers: [...markers] },
  };
}

function byPosition(releases: readonly Release[], previous: Mark | null): SurfaceDiff {
  const newest = releases[0];
  if (newest === undefined) {
    throw new AppError("invalid_response", "The page lists no release");
  }
  const next: Mark = { kind: "position", marker: newest.marker };
  if (previous?.kind !== "position") {
    return { fresh: coldStart(newest), known: [], atMark: null, next };
  }
  const index = releases.findIndex((release) => release.marker === previous.marker);
  // The marked release left the page, so its place is unknown: only the newest is offered,
  // and proposing a release that already has an entry changes nothing.
  if (index === -1) return { fresh: [newest], known: releases.slice(1), atMark: null, next };
  return {
    fresh: releases.slice(0, index).toReversed(),
    known: releases.slice(index),
    atMark: releases[index] ?? null,
    next,
  };
}

const DIFFS: Readonly<
  Record<Ordering, (releases: readonly Release[], previous: Mark | null) => SurfaceDiff>
> = { version: byVersion, date: byDate, position: byPosition };

/** What is new on one product surface since `previous`, and the mark to store after it. */
export function diffSurface(
  ordering: Ordering,
  releases: readonly Release[],
  previous: Mark | null,
): SurfaceDiff {
  return DIFFS[ordering](releases, previous);
}
