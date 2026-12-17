import { AppError, parse } from "@tracker/kernel";
import type { Json, Logger } from "@tracker/kernel";

import { entryId } from "../ids.ts";
import { entrySchema } from "../records.ts";
import type { Entry, EntrySeed } from "../records.ts";
import { now } from "./runtime.ts";
import type { EngineSource, Runtime } from "./runtime.ts";

/**
 * Proposes an entry for a source, from a poll or from an action alike. A new key is stored queued
 * and its first read is enqueued; a known key changes nothing and returns the stored entry.
 */
export async function proposeEntry(
  rt: Runtime,
  source: EngineSource,
  log: Logger,
  seed: EntrySeed<Json>,
): Promise<{ readonly created: boolean; readonly entry: Entry }> {
  const { store, queue } = rt.platform;
  const facts = parse(source.facts, seed.facts, `${source.id} facts`);
  const id = await entryId(source.id, seed.key);
  const at = now(rt);
  const entry: Entry = parse(
    entrySchema,
    {
      key: seed.key,
      url: seed.url,
      title: seed.title,
      publishedAt: seed.publishedAt,
      tags: seed.tags,
      facts,
      origin: seed.origin,
      figure: seed.figure,
      pulse: null,
      id,
      source: source.id,
      revision: 1,
      readRevision: 0,
      status: "queued",
      outcome: null,
      tier: null,
      readingId: null,
      listedAt: null,
      attempts: 0,
      // The read is enqueued now; the tick releases it only if that message is lost.
      wakeAt: at + rt.timing.firstReadGraceMs,
      firstSeenAt: at,
      updatedAt: at,
      version: 1,
      reread: null,
    },
    `${source.id} entry`,
  );
  if (await store.insertEntry(entry)) {
    log.info("engine.entry.proposed", { entry: id });
    await queue.send({ kind: "read", entry: id });
    return { created: true, entry };
  }
  const stored = await store.getEntry(id);
  if (stored === null) throw new AppError("internal", `The entry ${id} exists but cannot be read`);
  return { created: false, entry: stored };
}

/** One of a source's entries by its key, or null. */
export async function sourceEntry(
  rt: Runtime,
  source: EngineSource,
  key: string,
): Promise<Entry | null> {
  return rt.platform.store.getEntry(await entryId(source.id, key));
}
