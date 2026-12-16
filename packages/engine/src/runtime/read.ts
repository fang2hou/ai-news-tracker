import { AppError, parse } from "@tracker/kernel";
import type { Json, Logger } from "@tracker/kernel";

import { readingId } from "../ids.ts";
import { promotes } from "../outcome.ts";
import { readingSchema, verdictDraftSchema } from "../records.ts";
import type { Entry, EntryStatus, Outcome, Reading, RuleRef, Tier, Verdict } from "../records.ts";
import type { DecideInput, ReadContext, ReadOutcome } from "../source.ts";
import { recordFailure, recordSuccess } from "./incidents.ts";
import { planDeliveries } from "./plan.ts";
import { asAppError, now, retryDelay, sourceContext } from "./runtime.ts";
import type { EngineSource, Runtime } from "./runtime.ts";

const AI_PAUSE_MS = 10 * 60_000;

// The rule behind the verdict on a read that found nothing to publish.
export const NOTHING_RULE: RuleRef = { id: "engine.nothing", version: "1" };

function claimable(entry: Entry, at: number): boolean {
  return (
    entry.status === "queued" ||
    (entry.status === "reading" && entry.wakeAt !== null && entry.wakeAt <= at)
  );
}

// Where an entry rests when a read of it does not succeed: back where it stood before, or
// `failed` when it never had an outcome.
function restingStatus(entry: Entry): EntryStatus {
  if (entry.listedAt !== null) return "listed";
  return entry.outcome === null ? "failed" : "discarded";
}

async function toReading(
  source: EngineSource,
  entry: Entry,
  outcome: ReadOutcome<Json>,
  at: number,
): Promise<Reading> {
  const common = {
    id: await readingId(entry.id, entry.revision, outcome.inputHash, outcome.promptHash),
    entryId: entry.id,
    revision: entry.revision,
    inputHash: outcome.inputHash,
    promptHash: outcome.promptHash,
    model: outcome.model,
    usage: outcome.usage,
    createdAt: at,
  };
  const reading =
    outcome.kind === "document"
      ? {
          ...common,
          document: outcome.document,
          judgment: parse(source.judgment, outcome.judgment, `${source.id} judgment`),
          nothingReason: null,
          evidenceRef: outcome.evidenceRef,
        }
      : {
          ...common,
          document: null,
          judgment: null,
          nothingReason: outcome.reason,
          evidenceRef: null,
        };
  return parse(readingSchema, reading, `${source.id} reading`);
}

// The first reading stored under an id wins, so a replayed read reuses it and costs nothing.
async function keepReading(rt: Runtime, reading: Reading): Promise<Reading> {
  const { store } = rt.platform;
  if (await store.putReading(reading)) return reading;
  const stored = await store.getReading(reading.id);
  if (stored === null) throw new AppError("internal", `The reading ${reading.id} cannot be read`);
  return stored;
}

// A verdict is appended once per reading and rule, so a replayed job or a repeated request adds
// nothing.
export async function appendVerdictOnce(rt: Runtime, verdict: Omit<Verdict, "seq">): Promise<void> {
  const latest = (await rt.platform.store.listVerdicts(verdict.entryId)).at(-1);
  const same =
    latest !== undefined &&
    latest.readingId === verdict.readingId &&
    latest.rule.id === verdict.rule.id &&
    latest.rule.version === verdict.rule.version;
  if (!same) await rt.platform.store.appendVerdict(verdict);
}

interface Read {
  readonly rt: Runtime;
  readonly source: EngineSource;
  readonly claimed: Entry;
  readonly log: Logger;
}

// Writes the entry a read ends with. False when the lease was lost to another reader, who
// finishes the read instead.
async function finish(job: Read, next: Entry): Promise<boolean> {
  if (await job.rt.platform.store.updateEntry(next)) return true;
  job.log.warn("engine.read.lease_lost", { entry: next.id });
  return false;
}

async function fail(job: Read, error: unknown): Promise<void> {
  const { rt, claimed, log } = job;
  const failure = asAppError(error);
  const at = now(rt);
  if (failure.code === "ai_paused") {
    // The pause began mid-read. The entry goes back as the check before a claim would put it,
    // without using up an attempt or recording a failure: pausing is not breaking.
    log.info("engine.read.paused");
    await finish(job, {
      ...claimed,
      status: "queued",
      attempts: Math.max(0, claimed.attempts - 1),
      wakeAt: at + AI_PAUSE_MS,
      updatedAt: at,
      version: claimed.version + 1,
    });
    return;
  }
  const retry = failure.kind === "retryable" && claimed.attempts < rt.timing.readAttempts;
  const next: Entry = retry
    ? {
        ...claimed,
        status: "queued",
        wakeAt: at + retryDelay(rt.timing.readBackoffMs, claimed.attempts, failure),
        updatedAt: at,
        version: claimed.version + 1,
      }
    : {
        ...claimed,
        status: restingStatus(claimed),
        wakeAt: null,
        updatedAt: at,
        version: claimed.version + 1,
      };
  log.warn("engine.read.failed", { code: failure.code, attempts: claimed.attempts, retry });
  await finish(job, next);
  await recordFailure(rt, { subject: job.source.id, stage: "read" }, failure);
}

async function settleDocument(job: Read, reading: Reading, facts: Json): Promise<void> {
  const { rt, source, claimed } = job;
  let input: DecideInput<Json, Json>;
  let draft: { readonly outcome: Outcome; readonly tier: Tier | null; reasons: readonly string[] };
  try {
    const judgment = parse(source.judgment, reading.judgment, `${source.id} judgment`);
    input = { facts, tags: claimed.tags, publishedAt: claimed.publishedAt, judgment };
    const decided = parse(verdictDraftSchema, source.decide(input), `${source.id} verdict`);
    draft = { ...decided, tier: decided.outcome === "notify" ? decided.tier : null };
  } catch (error) {
    await fail(job, error);
    return;
  }
  const at = now(rt);
  await appendVerdictOnce(rt, {
    entryId: claimed.id,
    revision: claimed.revision,
    readingId: reading.id,
    rule: source.rule,
    inputs: {
      facts: input.facts,
      tags: input.tags,
      publishedAt: input.publishedAt,
      judgment: input.judgment,
    },
    outcome: draft.outcome,
    tier: draft.tier,
    reasons: draft.reasons,
    createdAt: at,
  });
  // The outcome only moves up; the document is replaced either way.
  const standing =
    claimed.outcome === null || promotes(claimed, draft)
      ? draft
      : { outcome: claimed.outcome, tier: claimed.tier };
  const listed = standing.outcome !== "discard";
  const next: Entry = {
    ...claimed,
    status: listed ? "listed" : "discarded",
    outcome: standing.outcome,
    tier: standing.tier,
    readingId: reading.id,
    listedAt: claimed.listedAt ?? (listed ? at : null),
    readRevision: claimed.revision,
    wakeAt: null,
    attempts: 0,
    updatedAt: at,
    version: claimed.version + 1,
  };
  if (!(await finish(job, next))) return;
  await recordSuccess(rt, { subject: source.id, stage: "read" });
  await planDeliveries(rt, next);
}

async function settleNothing(job: Read, reading: Reading): Promise<void> {
  const { rt, source, claimed } = job;
  const at = now(rt);
  await appendVerdictOnce(rt, {
    entryId: claimed.id,
    revision: claimed.revision,
    readingId: reading.id,
    rule: NOTHING_RULE,
    inputs: { reason: reading.nothingReason },
    outcome: "discard",
    tier: null,
    reasons: ["read.nothing"],
    createdAt: at,
  });
  const released = {
    readRevision: claimed.revision,
    wakeAt: null,
    attempts: 0,
    updatedAt: at,
    version: claimed.version + 1,
  };
  // A listed entry keeps its outcome and its last document; anything else is discarded.
  const next: Entry =
    claimed.listedAt === null
      ? {
          ...claimed,
          ...released,
          status: "discarded",
          outcome: "discard",
          tier: null,
          readingId: reading.id,
        }
      : { ...claimed, ...released, status: "listed" };
  if (!(await finish(job, next))) return;
  await recordSuccess(rt, { subject: source.id, stage: "read" });
  await planDeliveries(rt, next);
}

export async function read(rt: Runtime, id: string): Promise<void> {
  const { store } = rt.platform;
  const log = rt.log.child({ job: "read", entry: id });
  const entry = await store.getEntry(id);
  if (entry === null) {
    log.warn("engine.read.unknown_entry");
    return;
  }
  if (entry.status === "listed") {
    // Only a read written within the last lease can have stopped between listing the entry and
    // planning it. An older entry is left alone, so a stray or replayed job never sends old news
    // on a route added since.
    if (now(rt) - entry.updatedAt < rt.timing.readLeaseMs) await planDeliveries(rt, entry);
    return;
  }
  const at = now(rt);
  if (rt.platform.paused.ai) {
    if (claimable(entry, at)) {
      await store.updateEntry({
        ...entry,
        status: "queued",
        wakeAt: Math.max(entry.wakeAt ?? at, at + AI_PAUSE_MS),
        updatedAt: at,
        version: entry.version + 1,
      });
    }
    return;
  }
  const claimed = await store.claimEntryForReading(id, {
    now: at,
    until: at + rt.timing.readLeaseMs,
  });
  if (claimed === null) return;

  const source = rt.sources.get(claimed.source);
  if (source === undefined) {
    // No incident: a source removed from the deployment would never clear it.
    log.error("engine.read.unknown_source", { source: claimed.source });
    await store.updateEntry({
      ...claimed,
      status: restingStatus(claimed),
      wakeAt: null,
      updatedAt: now(rt),
      version: claimed.version + 1,
    });
    return;
  }
  const current: Read = { rt, source, claimed, log: log.child({ source: source.id }) };
  if (claimed.attempts > rt.timing.readAttempts) {
    await fail(
      current,
      new AppError(
        "timeout",
        `No read of ${id} finished within its lease in ${rt.timing.readAttempts} attempts`,
      ),
    );
    return;
  }
  const facts = source.facts.safeParse(claimed.facts);
  if (!facts.success) {
    await fail(current, new AppError("invalid_data", `The stored facts of ${id} no longer parse`));
    return;
  }

  let reading: Reading;
  try {
    const base = sourceContext(
      rt,
      source,
      at + rt.timing.readLeaseMs,
      current.log.child({ attempt: claimed.attempts }),
    );
    const { pdfText } = rt.platform;
    const ctx: ReadContext =
      pdfText === undefined
        ? base
        : {
            ...base,
            pdfText: (bytes, timeoutMs) => {
              if (rt.platform.paused.ai) {
                return Promise.reject(
                  new AppError("ai_paused", "AI is paused: no PDF conversion was made"),
                );
              }
              return pdfText(bytes, timeoutMs);
            },
          };
    const outcome = await source.read(ctx, { ...claimed, facts: facts.data });
    reading = await toReading(source, claimed, outcome, now(rt));
  } catch (error) {
    await fail(current, error);
    return;
  }
  const stored = await keepReading(rt, reading);
  if (stored.document === null) await settleNothing(current, stored);
  else await settleDocument(current, stored, facts.data);
}
