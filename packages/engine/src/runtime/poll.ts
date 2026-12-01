import { AppError, parse } from "@tracker/kernel";
import type { Json, Logger } from "@tracker/kernel";

import { entryId } from "../ids.ts";
import { entrySchema, pulseSchema } from "../records.ts";
import type { Entry } from "../records.ts";
import type { PollContext } from "../source.ts";
import { recordFailure, recordSuccess } from "./incidents.ts";
import { now, sourceContext } from "./runtime.ts";
import type { EngineSource, Runtime } from "./runtime.ts";

const MINUTE = 60_000;
const MAX_POLL_BACKOFF_MS = 60 * MINUTE;

// The wait after `failures` consecutive failed polls: double the interval per failure, at most
// an hour, and never sooner than the interval itself.
function pollBackoff(intervalMs: number, failures: number): number {
  return Math.max(intervalMs, Math.min(intervalMs * 2 ** failures, MAX_POLL_BACKOFF_MS));
}

function entries(rt: Runtime, source: EngineSource, log: Logger): PollContext<Json>["entries"] {
  const { store, queue } = rt.platform;
  const what = `${source.id} entry`;

  return {
    async propose(seed) {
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
        },
        what,
      );
      if (await store.insertEntry(entry)) {
        log.info("engine.entry.proposed", { entry: id });
        await queue.send({ kind: "read", entry: id });
        return { created: true, entry };
      }
      const stored = await store.getEntry(id);
      if (stored === null)
        throw new AppError("internal", `The entry ${id} exists but cannot be read`);
      return { created: false, entry: stored };
    },

    async revise(key, change) {
      const id = await entryId(source.id, key);
      const facts =
        change.facts === undefined
          ? undefined
          : parse(source.facts, change.facts, `${source.id} facts`);
      // One retry: the compare-and-set loses only to a claim or another revision in between.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const stored = await store.getEntry(id);
        if (stored === null)
          throw new AppError("not_found", `No ${source.id} entry has the key ${key}`);
        if (stored.status === "reading") return false;
        const at = now(rt);
        // Listed stays listed while it waits: listedAt and readingId are untouched. Attempts
        // count per revision, so a failed entry gets a full set again.
        const next: Entry = parse(
          entrySchema,
          {
            ...stored,
            ...(facts === undefined ? {} : { facts }),
            ...(change.title === undefined ? {} : { title: change.title }),
            ...(change.figure === undefined ? {} : { figure: change.figure }),
            ...(change.origin === undefined ? {} : { origin: change.origin }),
            revision: stored.revision + 1,
            status: "queued",
            attempts: 0,
            wakeAt: at,
            updatedAt: at,
            version: stored.version + 1,
          },
          what,
        );
        if (await store.updateEntry(next)) {
          log.info("engine.entry.revised", {
            entry: id,
            revision: next.revision,
            reason: change.reason,
          });
          return true;
        }
      }
      return false;
    },

    async get(key) {
      return store.getEntry(await entryId(source.id, key));
    },

    async pulse(key, pulse) {
      const value = parse(pulseSchema, pulse, `${source.id} pulse`);
      await store.setEntryPulse(await entryId(source.id, key), value);
    },
  };
}

export async function poll(rt: Runtime, sourceId: string): Promise<void> {
  const log = rt.log.child({ job: "poll", source: sourceId });
  const source = rt.sources.get(sourceId);
  if (source?.poll === undefined || source.pollEveryMinutes === null) {
    log.warn("engine.poll.unknown_source");
    return;
  }
  const { store } = rt.platform;
  const started = now(rt);
  const schedule = await store.getSchedule(source.id);
  // Only the tick's claim starts a poll, so a replayed or late message polls nothing.
  if (schedule === null || schedule.claimedUntil === null || schedule.claimedUntil <= started) {
    log.info("engine.poll.not_claimed");
    return;
  }
  const intervalMs = source.pollEveryMinutes * MINUTE;
  const ctx: PollContext<Json> = {
    // Another tick may claim the slot once this claim ends, so the poll must be done by then.
    ...sourceContext(rt, source, schedule.claimedUntil, log),
    entries: entries(rt, source, log),
  };
  try {
    await source.poll(ctx);
  } catch (error) {
    const at = now(rt);
    const failures = schedule.consecutiveFailures + 1;
    await store.recordPoll(source.id, {
      ok: false,
      at,
      nextPollAt: at + pollBackoff(intervalMs, failures),
    });
    log.warn("engine.poll.failed", { failures });
    await recordFailure(rt, { subject: source.id, stage: "poll" }, error);
    return;
  }
  await store.recordPoll(source.id, { ok: true, at: now(rt), nextPollAt: started + intervalMs });
  await recordSuccess(rt, { subject: source.id, stage: "poll" });
}
