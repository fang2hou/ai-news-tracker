import { AppError } from "@tracker/kernel";
import { z } from "zod";

import type { Ordering, Release } from "./parsers/index.ts";

const DAY_MS = 86_400_000;
// Far above what a vendor publishes in a window; past it the oldest anchors go first. A dropped
// anchor that is still on the page is proposed again, and proposing a release that already has
// an entry changes nothing.
export const MAX_SEEN_ANCHORS = 500;

export type SeenAnchor = {
  readonly marker: string;
  readonly day: number;
};

/**
 * What one product surface has already accounted for. On a versioned or ordered page it is a
 * high-water mark: a release is new only when it lies above it. A dated page keeps a trailing
 * window instead, because vendors publish dated notes a day or two late: every anchor seen with
 * a date inside the window, and the cutoff the first poll set.
 */
export type Mark =
  | { readonly kind: "version"; readonly version: string }
  | { readonly kind: "date"; readonly since: number; readonly seen: readonly SeenAnchor[] }
  | { readonly kind: "position"; readonly marker: string };

const day = z.number().int().nonnegative();

export const markSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("version"), version: z.string().min(1) }),
  z.object({
    kind: z.literal("date"),
    since: day,
    seen: z.array(z.object({ marker: z.string().min(1), day })).max(MAX_SEEN_ANCHORS),
  }),
  z.object({ kind: z.literal("position"), marker: z.string().min(1) }),
]) satisfies z.ZodType<Mark>;

export interface DiffOptions {
  readonly now: number;
  // How many days back a dated page is searched for entries published late.
  readonly windowDays: number;
}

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

type Versioned = Release & { readonly version: string };

// A version-ordered page knows a release by its stable version: one per version, the first
// listed, with the version as its marker.
function byStableVersion(releases: readonly Release[]): Versioned[] {
  const unique = new Map<string, Versioned>();
  for (const release of releases) {
    const { version } = release;
    if (version === null || !STABLE_VERSION.test(version) || unique.has(version)) continue;
    unique.set(version, { ...release, version, marker: version });
  }
  return [...unique.values()];
}

/**
 * One surface's releases as the poll identifies them, and so as their entries are keyed: by
 * stable version on a version-ordered page, and by the parser's marker otherwise. Anything that
 * looks up a page's entries goes through this, never the raw markers.
 */
export function identifiedReleases(ordering: Ordering, releases: readonly Release[]): Release[] {
  return ordering === "version" ? byStableVersion(releases) : [...releases];
}

function byVersion(releases: readonly Release[], previous: Mark | null): SurfaceDiff {
  const ordered = byStableVersion(releases).toSorted((a, b) =>
    compareVersions(b.version, a.version),
  );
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

type Dated = Release & { readonly publishedAt: number };

function byDate(
  releases: readonly Release[],
  previous: Mark | null,
  { now, windowDays }: DiffOptions,
): SurfaceDiff {
  const dated = releases.filter((release): release is Dated => release.publishedAt !== null);
  const newestDay = Math.max(...dated.map((release) => release.publishedAt));
  const newest = dated.find((release) => release.publishedAt === newestDay);
  if (newest === undefined) {
    throw new AppError("invalid_response", "The page lists no dated release");
  }
  const windowStart = Math.floor(now / DAY_MS) * DAY_MS - windowDays * DAY_MS;
  const window = (since: number, seen: readonly SeenAnchor[]): Extract<Mark, { kind: "date" }> => {
    const kept = new Map<string, number>();
    for (const anchor of seen) {
      if (anchor.day >= windowStart && !kept.has(anchor.marker))
        kept.set(anchor.marker, anchor.day);
    }
    const anchors = [...kept]
      .map(([marker, at]) => ({ marker, day: at }))
      .toSorted((a, b) => b.day - a.day)
      .slice(0, MAX_SEEN_ANCHORS);
    return { kind: "date", since, seen: anchors };
  };
  const onPage = dated.map((release) => ({ marker: release.marker, day: release.publishedAt }));
  // A first look announces only the newest entry, and nothing dated before it ever after.
  if (previous?.kind !== "date") {
    return { fresh: coldStart(newest), known: [], atMark: null, next: window(newestDay, onPage) };
  }
  const floor = Math.max(previous.since, windowStart);
  const seen = new Set(previous.seen.map((anchor) => anchor.marker));
  const isNew = (release: Dated): boolean =>
    release.publishedAt >= floor && !seen.has(release.marker);
  return {
    fresh: dated
      .filter(isNew)
      .toReversed()
      .toSorted((a, b) => a.publishedAt - b.publishedAt),
    known: dated.filter((release) => !isNew(release)),
    atMark: null,
    next: window(previous.since, [
      ...onPage.filter((anchor) => anchor.day >= floor),
      ...previous.seen,
    ]),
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
  Record<
    Ordering,
    (releases: readonly Release[], previous: Mark | null, options: DiffOptions) => SurfaceDiff
  >
> = { version: byVersion, date: byDate, position: byPosition };

/** What is new on one product surface since `previous`, and the mark to store after it. */
export function diffSurface(
  ordering: Ordering,
  releases: readonly Release[],
  previous: Mark | null,
  options: DiffOptions,
): SurfaceDiff {
  return DIFFS[ordering](releases, previous, options);
}
