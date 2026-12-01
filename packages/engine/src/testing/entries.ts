import { AppError } from "@tracker/kernel";
import type { Clock, Json } from "@tracker/kernel";

import { entryId } from "../ids.ts";
import { manualClock } from "../memory/clock.ts";
import type { Entry, EntrySeed } from "../records.ts";
import type { PollContext } from "../source.ts";
import { TEST_EPOCH } from "./rows.ts";

export type PollEntries<Facts> = PollContext<Facts>["entries"];

export interface Revision<Facts> {
  readonly key: string;
  readonly change: Parameters<PollEntries<Facts>["revise"]>[1];
  // False when the entry was marked busy and the revision was refused.
  readonly accepted: boolean;
}

export interface RecordingEntries<Facts> extends PollEntries<Facts> {
  // Every propose call, in order, whether or not it created an entry.
  readonly proposals: readonly EntrySeed<Facts>[];
  // Every revise call on a known entry, in order.
  readonly revisions: readonly Revision<Facts>[];
  // While an entry is busy, `revise` reports false for it, as when it is being read.
  setBusy(key: string, busy?: boolean): void;
  list(): readonly Entry<Facts>[];
}

/**
 * The `PollContext.entries` a source sees, without the engine behind it: entries live in a map,
 * a proposal of a known key returns the stored entry untouched, and an accepted revision bumps
 * `revision` and `version` and applies the new facts and title. Revising a key that was never
 * proposed rejects with `not_found`. Time comes from `clock`, by default fixed at `TEST_EPOCH`.
 */
export function recordingEntries<Facts = Json>(
  options: { readonly source?: string; readonly clock?: Clock } = {},
): RecordingEntries<Facts> {
  const source = options.source ?? "alpha";
  const clock = options.clock ?? manualClock(TEST_EPOCH);
  const entries = new Map<string, Entry<Facts>>();
  const busy = new Set<string>();
  const proposals: EntrySeed<Facts>[] = [];
  const revisions: Revision<Facts>[] = [];

  return {
    proposals,
    revisions,
    async propose(seed) {
      proposals.push(seed);
      const known = entries.get(seed.key);
      if (known !== undefined) return { created: false, entry: known };
      const now = clock.now();
      const entry: Entry<Facts> = {
        ...seed,
        id: await entryId(source, seed.key),
        source,
        revision: 1,
        readRevision: 0,
        status: "queued",
        outcome: null,
        tier: null,
        readingId: null,
        listedAt: null,
        attempts: 0,
        wakeAt: null,
        firstSeenAt: now,
        updatedAt: now,
        version: 1,
      };
      entries.set(seed.key, entry);
      return { created: true, entry };
    },
    async revise(key, change) {
      const known = entries.get(key);
      if (known === undefined) throw new AppError("not_found", `No entry has the key ${key}`);
      const accepted = !busy.has(key);
      revisions.push({ key, change, accepted });
      if (!accepted) return false;
      entries.set(key, {
        ...known,
        ...(change.facts === undefined ? {} : { facts: change.facts }),
        ...(change.title === undefined ? {} : { title: change.title }),
        revision: known.revision + 1,
        updatedAt: clock.now(),
        version: known.version + 1,
      });
      return true;
    },
    async get(key) {
      return entries.get(key) ?? null;
    },
    setBusy(key, isBusy = true) {
      if (isBusy) busy.add(key);
      else busy.delete(key);
    },
    list: () => [...entries.values()],
  };
}
