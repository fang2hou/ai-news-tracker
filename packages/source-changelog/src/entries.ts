import { figureSchema } from "@tracker/engine";
import type { Origin, PollContext } from "@tracker/engine";
import { parse, sha256Hex } from "@tracker/kernel";
import type { LogFields } from "@tracker/kernel";

import type { ChangelogConfig } from "./config.ts";
import { factsSchema } from "./facts.ts";
import type { Facts, Identity } from "./facts.ts";
import { recordLatest } from "./latest.ts";

const HOUR_MS = 3_600_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function normalizeNotes(notes: string): string {
  return notes
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t]+(?=\n|$)/gu, "")
    .trim();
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

async function storeNotes(ctx: PollContext<Facts>, notes: string) {
  // Copied so the bytes sit on an `ArrayBuffer` under the Workers types too, whose `encode` is
  // typed over any `ArrayBufferLike`.
  const bytes = new Uint8Array(encoder.encode(notes));
  return { notesRef: await ctx.blobs.put(bytes), notesHash: await sha256Hex(bytes) };
}

/** A release's figure: its version without a leading `v`, or null when it has none that fits. */
export function releaseFigure(version: string | null): string | null {
  const figure = (version ?? "").trim().replace(/^v(?=\d)/iu, "");
  return figureSchema.safeParse(figure).success ? figure : null;
}

export interface Proposal {
  // The watch's name, under which its latest release is recorded.
  readonly watch: string;
  readonly key: string;
  readonly url: string;
  readonly title: string;
  readonly publishedAt: number | null;
  readonly tags: readonly string[];
  readonly origin: Origin;
  readonly identity: Identity;
  readonly notes: string;
}

/**
 * Stores the release's notes and proposes its entry. Proposing a known key changes nothing. A
 * new entry with a figure becomes the watch's latest release.
 */
export async function proposeRelease(
  ctx: PollContext<Facts>,
  proposal: Proposal,
  fields: LogFields,
): Promise<void> {
  const notes = normalizeNotes(proposal.notes);
  const facts: Facts = {
    ...proposal.identity,
    ...(await storeNotes(ctx, notes)),
    seenAt: ctx.now(),
  };
  const figure = releaseFigure(proposal.identity.version);
  const { created } = await ctx.entries.propose({
    key: proposal.key,
    url: proposal.url,
    title: proposal.title,
    publishedAt: proposal.publishedAt,
    tags: proposal.tags,
    facts,
    origin: proposal.origin,
    figure,
  });
  if (!created) return;
  ctx.log.info("changelog.proposed", { ...fields, key: proposal.key });
  if (figure !== null) {
    await recordLatest(ctx.state, proposal.watch, {
      figure,
      key: proposal.key,
      publishedAt: proposal.publishedAt,
      seenAt: facts.seenAt,
    });
  }
}

export interface Revision {
  readonly key: string;
  readonly title: string;
  readonly origin: Origin;
  readonly version: string | null;
  readonly notes: string;
}

/**
 * Revises a known, still fresh release whose notes changed by at least `minRevisionChars`
 * since the entry last stored them, or whose notes were empty until now. Returns false when the entry is being read and the revision
 * has to wait for the next poll.
 */
export async function reviseRelease(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
  revision: Revision,
  fields: LogFields,
): Promise<boolean> {
  const { key } = revision;
  const entry = await ctx.entries.get(key);
  if (entry === null) return true;
  const known = parse(factsSchema, entry.facts, "changelog entry facts");
  const releasedAt = entry.publishedAt ?? known.seenAt;
  if (ctx.now() - releasedAt > config.freshHours * HOUR_MS) return true;
  const notes = normalizeNotes(revision.notes);
  if ((await sha256Hex(notes)) === known.notesHash) return true;
  const previous = await ctx.blobs.get(known.notesRef);
  const before = previous === null ? "" : decoder.decode(previous);
  const changed = changedChars(before, notes);
  // Notes that arrive after the release (a tag whose changelog section is written later) are
  // read whatever their length: the first reading had nothing to read.
  if (changed < config.minRevisionChars && before.trim() !== "") return true;
  const revised = await ctx.entries.revise(key, {
    facts: { ...known, ...(await storeNotes(ctx, notes)), version: revision.version },
    title: revision.title,
    figure: releaseFigure(revision.version),
    origin: revision.origin,
    reason: "notes_changed",
  });
  ctx.log.info(revised ? "changelog.revised" : "changelog.revision_deferred", {
    ...fields,
    key,
    changed,
  });
  return revised;
}
