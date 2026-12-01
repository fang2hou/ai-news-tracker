import type { EntrySeed, PollContext } from "@tracker/engine";
import { AppError, parse, sha256Hex } from "@tracker/kernel";
import { z } from "zod";

import type { ChangelogConfig, PageWatch } from "./config.ts";
import type { Facts } from "./facts.ts";
import { factsSchema } from "./facts.ts";
import { diffSurface, markSchema } from "./marks.ts";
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

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function normalizeNotes(notes: string): string {
  return notes
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t]+(?=\n|$)/gu, "")
    .trim();
}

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

// How many characters differ between two texts, as the span between their common prefix and
// their common suffix.
export function changedChars(before: string, after: string): number {
  const shorter = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shorter && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < shorter - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }
  return Math.max(before.length, after.length) - prefix - suffix;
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

interface Settings {
  readonly config: ChangelogConfig;
  readonly watch: PageWatch;
}

async function storeNotes(ctx: PollContext<Facts>, notes: string) {
  const bytes = encoder.encode(notes);
  return { notesRef: await ctx.blobs.put(bytes), notesHash: await sha256Hex(bytes) };
}

async function propose(ctx: PollContext<Facts>, { watch }: Settings, release: Release) {
  const notes = normalizeNotes(release.notes);
  const facts: Facts = {
    kind: "page",
    product: watch.id,
    surface: release.surface,
    version: release.version,
    marker: release.marker,
    ...(await storeNotes(ctx, notes)),
    seenAt: ctx.now(),
  };
  const seed: EntrySeed<Facts> = {
    key: releaseKey(watch.id, release.surface, release.marker),
    url: watch.pageUrl,
    title: releaseTitle(watch, release),
    publishedAt: release.publishedAt,
    tags: [watch.id],
    facts,
  };
  const { created } = await ctx.entries.propose(seed);
  if (created) ctx.log.info("changelog.proposed", { product: watch.id, key: seed.key });
}

// Returns false when the entry is being read and the revision has to wait for the next poll.
async function reviseIfChanged(
  ctx: PollContext<Facts>,
  { config, watch }: Settings,
  release: Release,
): Promise<boolean> {
  const key = releaseKey(watch.id, release.surface, release.marker);
  const entry = await ctx.entries.get(key);
  if (entry === null) return true;
  const known = parse(factsSchema, entry.facts, "changelog entry facts");
  const releasedAt = entry.publishedAt ?? known.seenAt;
  if (ctx.now() - releasedAt > config.freshHours * HOUR_MS) return true;
  const notes = normalizeNotes(release.notes);
  if ((await sha256Hex(notes)) === known.notesHash) return true;
  const previous = await ctx.blobs.get(known.notesRef);
  const changed = changedChars(previous === null ? "" : decoder.decode(previous), notes);
  if (changed < config.minRevisionChars) return true;
  const revised = await ctx.entries.revise(key, {
    facts: { ...known, ...(await storeNotes(ctx, notes)), version: release.version },
    title: releaseTitle(watch, release),
    reason: "notes_changed",
  });
  ctx.log.info(revised ? "changelog.revised" : "changelog.revision_deferred", {
    product: watch.id,
    key,
    changed,
  });
  return revised;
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
  const pageHash = await sha256Hex(JSON.stringify([watch.parser, watch.surfaces, body]));
  if (state?.pageHash === pageHash) {
    ctx.log.debug("changelog.unchanged", { product: watch.id });
    return;
  }

  const parser = PARSERS[watch.parser];
  const settings = { config, watch };
  const marks: Record<string, Mark> = {};
  const fresh: Release[] = [];
  const candidates: Release[] = [];
  const isFresh = (at: number): boolean => ctx.now() - at <= config.freshHours * HOUR_MS;
  for (const [surface, releases] of bySurface(watch, parser.parse(body))) {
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

  for (const release of fresh) await propose(ctx, settings, release);
  let settled = true;
  for (const release of candidates) {
    settled = (await reviseIfChanged(ctx, settings, release)) && settled;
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
