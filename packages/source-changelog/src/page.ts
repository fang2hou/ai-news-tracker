import type { PollContext } from "@tracker/engine";
import { AppError, isAppError, parse, sha256Hex } from "@tracker/kernel";
import { z } from "zod";

import { watchOrigin } from "./config.ts";
import type { ChangelogConfig, PageWatch } from "./config.ts";
import { proposeRelease, releaseFigure, reviseRelease } from "./entries.ts";
import type { Facts } from "./facts.ts";
import { LATEST, healLatest, lacksEarlier, latestSchema } from "./latest.ts";
import { diffSurface, identifiedReleases, markSchema } from "./marks.ts";
import type { Mark } from "./marks.ts";
import { PARSERS } from "./parsers/index.ts";
import type { Release } from "./parsers/index.ts";

const PARTITION = "page";
const HOUR_MS = 3_600_000;
// The ChatGPT changelog is over 5 MB of HTML; the guarded fetch fails a larger body outright.
const MAX_PAGE_BYTES = 16 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;

const pageStateSchema = z.strictObject({
  // The hash of what was last parsed in full: the page body and the parsing settings.
  pageHash: z.string().min(1),
  // One mark per surface; the key "" stands for releases outside any surface.
  marks: z.record(z.string(), markSchema),
}) satisfies z.ZodType<PageState>;

type PageState = {
  readonly pageHash: string;
  readonly marks: Readonly<Record<string, Mark>>;
};

/** Stable for the release and independent of its notes. */
export function releaseKey(product: string, surface: string | null, marker: string): string {
  return ["page", product, ...(surface === null ? [] : [surface]), marker]
    .map(encodeURIComponent)
    .join("/");
}

// A bare version says nothing in a list of several products, so the product name goes first. A
// label that already names its surface stands on its own.
export function releaseTitle(watch: PageWatch, release: Release): string {
  return /^v?\d/u.test(release.label) ? `${watch.label} ${release.label}` : release.label;
}

function statusError(watch: PageWatch, status: number): AppError {
  const details = { product: watch.id, status };
  const message = `The changelog page for ${watch.id} answered HTTP ${status}`;
  if (status === 429) return new AppError("rate_limited", message, { details });
  if (status >= 500) return new AppError("upstream_unavailable", message, { details });
  return new AppError("upstream_rejected", message, { details });
}

async function fetchPage(ctx: PollContext<Facts>, watch: PageWatch): Promise<string> {
  const response = await ctx.fetch(watch.fetchUrl, {
    headers: { accept: "text/markdown, text/html;q=0.9, text/plain;q=0.8" },
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: MAX_PAGE_BYTES,
  });
  if (!response.ok) throw statusError(watch, response.status);
  return response.text();
}

function bySurface(watch: PageWatch, releases: readonly Release[]): Map<string, Release[]> {
  const groups = new Map<string, Release[]>();
  const watched = new Set(watch.surfaces);
  for (const release of releases) {
    const surface = release.surface ?? "";
    if (watched.size > 0 && !watched.has(surface)) continue;
    const group = groups.get(surface);
    if (group === undefined) groups.set(surface, [release]);
    else group.push(release);
  }
  const missing = watch.surfaces.filter((surface) => !groups.has(surface));
  if (groups.size === 0 || missing.length > 0) {
    throw new AppError("invalid_response", `The changelog page for ${watch.id} lost its releases`, {
      details: { product: watch.id, missing },
    });
  }
  return groups;
}

async function reconcileRexLatest(
  ctx: PollContext<Facts>,
  watch: PageWatch,
  body: string,
): Promise<Map<string, Release[]> | undefined> {
  if (watch.parser !== "rex") return undefined;
  const row = await ctx.state.get(LATEST, watch.id);
  if (row === null) return undefined;
  const latest = latestSchema.safeParse(row.value).data;
  if (latest === undefined) {
    ctx.log.warn("changelog.latest_unreadable", { key: watch.id });
    return undefined;
  }
  const stale = ["windows-", "ios-", "server-"].some((prefix) =>
    latest.key?.startsWith(releaseKey(watch.id, null, prefix)),
  );
  if (!stale) return undefined;
  const groups = bySurface(watch, PARSERS.rex.parse(body));
  const releases = [...groups.values()]
    .flat()
    .toSorted((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
  const newest = releases.find((release) => releaseFigure(release.version) !== null);
  const figure = newest === undefined ? null : releaseFigure(newest.version);
  if (newest === undefined || figure === null) return groups;
  const key = releaseKey(watch.id, newest.surface, newest.marker);
  const entry = await ctx.entries.get(key);
  const written = await ctx.state.put(
    LATEST,
    watch.id,
    {
      figure,
      key,
      publishedAt: newest.publishedAt,
      seenAt: entry?.firstSeenAt ?? ctx.now(),
      ...(latest.earlier === undefined ? {} : { earlier: latest.earlier }),
    },
    { ifVersion: row.version },
  );
  if (!written) {
    const current = await ctx.state.get(LATEST, watch.id);
    const currentLatest = latestSchema.safeParse(current?.value).data;
    if (!currentLatest?.key?.startsWith(releaseKey(watch.id, null, "mac-"))) {
      throw new AppError("conflict", `The latest release for ${watch.id} changed during the poll`);
    }
  }
  return groups;
}

function propose(ctx: PollContext<Facts>, watch: PageWatch, release: Release): Promise<void> {
  return proposeRelease(
    ctx,
    {
      watch: watch.id,
      key: releaseKey(watch.id, release.surface, release.marker),
      url: watch.pageUrl,
      title: releaseTitle(watch, release),
      publishedAt: release.publishedAt,
      tags: watch.parser === "openai-desktop" ? [watch.id, "desktop-app"] : [watch.id],
      origin: watchOrigin(watch),
      identity: {
        kind: "page",
        product: watch.id,
        surface: release.surface,
        version: release.version,
        marker: release.marker,
      },
      notes: release.notes,
    },
    { product: watch.id },
  );
}

function revise(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
  watch: PageWatch,
  release: Release,
): Promise<boolean> {
  return reviseRelease(
    ctx,
    config,
    {
      key: releaseKey(watch.id, release.surface, release.marker),
      title: releaseTitle(watch, release),
      origin: watchOrigin(watch),
      version: release.version,
      notes: release.notes,
    },
    { product: watch.id },
  );
}

/**
 * One watched page: fetch it, find what is new on each surface since the stored marks, propose
 * and revise entries, then store the new marks. The marks and the page hash are written only
 * after every proposal succeeded and every revision was accepted, so anything left undone is
 * found again on the next poll; proposing a release that already has an entry changes nothing.
 */
export async function pollPage(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
  watch: PageWatch,
): Promise<void> {
  const row = await ctx.state.get(PARTITION, watch.id);
  const state: PageState | null =
    row === null ? null : parse(pageStateSchema, row.value, "changelog page state");
  const body = await fetchPage(ctx, watch);
  const reconciled = await reconcileRexLatest(ctx, watch, body);
  const parser = PARSERS[watch.parser];
  let groups = reconciled;
  const parsed = (): Map<string, Release[]> => (groups ??= bySurface(watch, parser.parse(body)));
  // A row written before `earlier` was kept gets it from this page once, even when the page is
  // unchanged, so its panel row can fall back without waiting for the next release.
  // An unchanged page was never parsed before, so a page this parse rejects only skips the
  // filling in; a changed one fails below as it always has.
  if (await lacksEarlier(ctx.state, watch.id)) {
    let releases: Release[] | null = null;
    try {
      releases = [...parsed().values()].flatMap((surface) =>
        identifiedReleases(parser.ordering, surface),
      );
    } catch (error) {
      ctx.log.warn("changelog.latest_heal_skipped", {
        product: watch.id,
        code: isAppError(error) ? error.code : "internal",
      });
    }
    if (releases !== null) {
      const recent = releases
        .filter((release) => releaseFigure(release.version) !== null)
        .toSorted((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
      const keys = recent.map((release) => releaseKey(watch.id, release.surface, release.marker));
      const healed = await healLatest(ctx, watch.id, keys);
      if (healed !== null) ctx.log.info("changelog.latest_healed", { product: watch.id, healed });
    }
  }
  const pageHash = await sha256Hex(JSON.stringify([watch.parser, watch.surfaces, body]));
  if (state?.pageHash === pageHash) {
    ctx.log.debug("changelog.unchanged", { product: watch.id });
    return;
  }

  const marks: Record<string, Mark> = {};
  const fresh: Release[] = [];
  const candidates: Release[] = [];
  const isFresh = (at: number): boolean => ctx.now() - at <= config.freshHours * HOUR_MS;
  for (const [surface, releases] of parsed()) {
    const diff = diffSurface(parser.ordering, releases, state?.marks[surface] ?? null, {
      now: ctx.now(),
      windowDays: config.dateWindowDays,
    });
    marks[surface] = diff.next;
    fresh.push(...diff.fresh);
    candidates.push(
      ...diff.known.filter((release) =>
        release.publishedAt === null ? release === diff.atMark : isFresh(release.publishedAt),
      ),
    );
  }

  for (const release of fresh) await propose(ctx, watch, release);
  let settled = true;
  for (const release of candidates) {
    settled = (await revise(ctx, config, watch, release)) && settled;
  }
  if (!settled) return;

  const next: PageState = { pageHash, marks: { ...state?.marks, ...marks } };
  const written = await ctx.state.put(PARTITION, watch.id, next, { ifVersion: row?.version ?? 0 });
  if (!written) {
    throw new AppError("conflict", `The state of ${watch.id} changed during the poll`, {
      details: { product: watch.id },
    });
  }
  ctx.log.info("changelog.polled", { product: watch.id, proposed: fresh.length });
}
