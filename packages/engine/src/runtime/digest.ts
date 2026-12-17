import { AppError, isAppError, parse } from "@tracker/kernel";
import type { Logger } from "@tracker/kernel";
import { z } from "zod";

import { digestBodySchema, issueId } from "../digest.ts";
import type {
  Digest,
  DigestBody,
  DigestContext,
  DigestItem,
  DigestOutcome,
  Issue,
  IssueWindow,
} from "../digest.ts";
import { digestItems, issueBody, issueMessage } from "../digest-items.ts";
import { currentPeriod } from "../digest-period.ts";
import type { Llm, Original } from "../source.ts";
import type { EngineStore } from "../store.ts";
import { recordFailure, recordSuccess } from "./incidents.ts";
import { asAppError, now, outputContext, retryDelay } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";

const AI_PAUSE_MS = 10 * 60_000;
// The writer stops starting work this long before its lease ends, to settle the issue in time.
const SETTLE_MARGIN_MS = 60_000;
const DUE_ISSUES_PER_TICK = 10;
// A writer that keeps returning drafts is stopped here, well past any writer's planned steps.
export const DRAFT_STEPS = 16;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// What the engine keeps of a writer's draft: the draft and how many steps made it.
const draftBlobSchema = z.strictObject({
  step: z.number().int().positive(),
  draft: z.json(),
});
type DraftBlob = z.infer<typeof draftBlobSchema>;

/** A digest as the engine runs it: with the model client it writes with. */
export interface EngineDigest {
  readonly digest: Digest;
  readonly llm: Llm;
}

interface Writing {
  readonly rt: Runtime;
  readonly digest: EngineDigest;
  readonly log: Logger;
}

function windowOf(issue: Issue): IssueWindow {
  return { key: issue.period, windowStart: issue.windowStart, windowEnd: issue.windowEnd };
}

/**
 * The tick's part for one digest: the issue of its current period exists once its writing has
 * begun, until the period goes stale. A period missed while the deployment was down is not
 * written later.
 */
export async function openIssue(rt: Runtime, digest: Digest, at: number): Promise<void> {
  const period = currentPeriod(digest.schedule, rt.deployment.timeZone, at);
  if (at >= period.staleAt) return;
  const id = issueId(digest.id, period.key);
  if ((await rt.platform.store.getIssue(id)) !== null) return;
  const inserted = await rt.platform.store.insertIssue({
    id,
    digest: digest.id,
    period: period.key,
    windowStart: period.windowStart,
    windowEnd: period.windowEnd,
    publishAt: period.publishAt,
    staleAt: period.staleAt,
    state: "queued",
    attempts: 0,
    wakeAt: at,
    body: null,
    skippedReason: null,
    itemCount: 0,
    model: null,
    promptHash: null,
    inputHash: null,
    evidenceRef: null,
    usage: null,
    writtenAt: null,
    lastErrorCode: null,
    draftRef: null,
    sendState: null,
    sendAttempts: 0,
    providerMessageId: null,
    sendErrorCode: null,
    createdAt: at,
    updatedAt: at,
    version: 1,
  });
  // The tick's other parts run alongside this one, so the new issue is woken here.
  if (inserted)
    await rt.platform.queue.send({ kind: "digest", digest: digest.id, period: period.key });
}

/** The tick's part that wakes every issue due for writing or sending. */
export async function wakeIssues(rt: Runtime, at: number): Promise<void> {
  const due = await rt.platform.store.listDueIssues({ now: at, limit: DUE_ISSUES_PER_TICK });
  for (const issue of due) {
    await rt.platform.queue.send({ kind: "digest", digest: issue.digest, period: issue.period });
  }
}

// A store or blob call that throws something other than an `AppError` met a passing failure of
// the platform, so the step is tried again later from the draft it was given.
async function stored<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isAppError(error)) throw error;
    throw new AppError("upstream_unavailable", `${what} failed`, { cause: error });
  }
}

// Writes the issue a step ends with. False when another handler changed it first.
async function save(job: Writing, next: Issue): Promise<boolean> {
  if (await job.rt.platform.store.updateIssue(next)) return true;
  job.log.warn("engine.digest.lost", { issue: next.id, state: next.state });
  return false;
}

async function failWriting(job: Writing, claimed: Issue, error: unknown): Promise<void> {
  const { rt, digest, log } = job;
  const failure = asAppError(error);
  const at = now(rt);
  const base = { updatedAt: at, version: claimed.version + 1, lastErrorCode: failure.code };
  if (failure.code === "ai_paused") {
    log.info("engine.digest.paused");
    await save(job, {
      ...claimed,
      ...base,
      state: "queued",
      attempts: Math.max(0, claimed.attempts - 1),
      wakeAt: at + AI_PAUSE_MS,
    });
    return;
  }
  const retry = failure.kind === "retryable" && claimed.attempts < rt.timing.issueAttempts;
  log.warn("engine.digest.failed", { code: failure.code, attempts: claimed.attempts, retry });
  // A retry keeps the draft pointer the claim carried, so the step runs again from the same draft.
  const saved = await save(
    job,
    retry
      ? {
          ...claimed,
          ...base,
          state: "queued",
          wakeAt: at + retryDelay(rt.timing.issueBackoffMs, claimed.attempts, failure),
        }
      : { ...claimed, ...base, state: "failed", wakeAt: null, draftRef: null },
  );
  // A handler that lost the issue to another reports nothing: the winner's outcome stands.
  if (saved) await recordFailure(rt, { subject: digest.digest.id, stage: "digest" }, failure);
}

// The draft the writer's last step left. A draft whose blob is gone, or holds no draft this engine
// can read, starts the writing over; failing to reach the blob store is retried.
async function loadDraft(job: Writing, issue: Issue): Promise<DraftBlob | null> {
  const draftRef = issue.draftRef;
  if (draftRef === null) return null;
  const bytes = await stored("Reading the draft", () => job.rt.platform.blobs.get(draftRef));
  if (bytes === null) {
    job.log.warn("engine.digest.draft_missing", { draftRef });
    return null;
  }
  try {
    return parse(draftBlobSchema, JSON.parse(decoder.decode(bytes)), "digest draft");
  } catch (error) {
    job.log.warn("engine.digest.draft_malformed", { draftRef, code: asAppError(error).code });
    return null;
  }
}

function originalReader(
  job: Writing,
): (source: string, evidenceRef: string) => Promise<Original | null> {
  const { rt, log } = job;
  return async (sourceId, evidenceRef) => {
    const source = rt.sources.get(sourceId);
    if (source?.original === undefined) return null;
    const bytes = await stored("Reading an original", () => rt.platform.blobs.get(evidenceRef));
    if (bytes === null) return null;
    try {
      return source.original(bytes);
    } catch (error) {
      log.warn("engine.digest.original_unreadable", {
        evidenceRef,
        code: asAppError(error).code,
      });
      return null;
    }
  };
}

function windowReader(job: Writing, window: IssueWindow): () => Promise<DigestItem[]> {
  const { rt, log } = job;
  const releases = (source: string) => rt.sources.get(source)?.releases === true;
  return () =>
    stored("Reading the window", () => digestItems(rt.platform.store, window, log, releases));
}

// The entries an issue continued from a draft may link: those its refs name that are listed in
// its window, read in one call rather than by scanning the window again.
async function linkable(
  store: EngineStore,
  window: IssueWindow,
  body: DigestBody,
): Promise<ReadonlySet<string>> {
  const refs = body.sections.flatMap((section) =>
    section.paragraphs.flatMap((paragraph) => paragraph.refs.map((ref) => ref.entry)),
  );
  const entries = await stored("Reading the linked entries", () =>
    store.getEntries([...new Set(refs)]),
  );
  return new Set(
    entries
      .filter((entry) => {
        const at = entry.listedAt;
        return at !== null && at >= window.windowStart && at < window.windowEnd;
      })
      .map((entry) => entry.id),
  );
}

// Keeps a writer's draft and queues its next step at once, in a lease of its own.
async function step(
  job: Writing,
  claimed: Issue,
  itemCount: number,
  previous: DraftBlob | null,
  draft: unknown,
): Promise<null> {
  const { rt, digest, log } = job;
  const number = (previous?.step ?? 0) + 1;
  if (number >= DRAFT_STEPS) {
    await failWriting(
      job,
      claimed,
      new AppError(
        "internal",
        `The writer of ${claimed.id} did not finish in ${DRAFT_STEPS} steps`,
      ),
    );
    return null;
  }
  let saved: boolean;
  try {
    const blob: DraftBlob = { step: number, draft: parse(z.json(), draft, "digest draft") };
    const bytes = new Uint8Array(encoder.encode(JSON.stringify(blob)));
    const draftRef = await stored("Keeping the draft", () => rt.platform.blobs.put(bytes));
    const settledAt = now(rt);
    saved = await stored("Settling the step", () =>
      save(job, {
        ...claimed,
        state: "queued",
        attempts: 0,
        wakeAt: settledAt,
        draftRef,
        itemCount,
        lastErrorCode: null,
        updatedAt: settledAt,
        version: claimed.version + 1,
      }),
    );
  } catch (error) {
    await failWriting(job, claimed, error);
    return null;
  }
  if (!saved) return null;
  log.info("engine.digest.step", { step: number, items: itemCount });
  await recordSuccess(rt, { subject: digest.digest.id, stage: "digest" });
  await rt.platform.queue.send({
    kind: "digest",
    digest: digest.digest.id,
    period: claimed.period,
  });
  return null;
}

// Writes a claimable issue. Returns the issue as it then stands, or null when this handler did
// not write it.
async function write(job: Writing, issue: Issue): Promise<Issue | null> {
  const { rt, digest, log } = job;
  const at = now(rt);
  if (rt.platform.paused.ai) {
    await save(job, {
      ...issue,
      state: "queued",
      wakeAt: Math.max(issue.wakeAt ?? at, at + AI_PAUSE_MS),
      updatedAt: at,
      version: issue.version + 1,
    });
    return null;
  }
  const claimed: Issue = {
    ...issue,
    state: "writing",
    attempts: issue.attempts + 1,
    wakeAt: at + rt.timing.issueLeaseMs,
    updatedAt: at,
    version: issue.version + 1,
  };
  if (!(await rt.platform.store.updateIssue(claimed))) return null;
  if (claimed.attempts > rt.timing.issueAttempts) {
    await failWriting(
      job,
      claimed,
      new AppError(
        "timeout",
        `No write of ${claimed.id} finished within its lease in ${rt.timing.issueAttempts} attempts`,
      ),
    );
    return null;
  }

  // The lease: re-deliveries leave a claimed issue alone until `wakeAt`, and after it any handler
  // may claim the issue again. Expiry alone does not stop this handler: its settlement still lands
  // when nobody has claimed the issue since, and loses the version check when somebody has.
  const window = windowOf(claimed);
  const readWindow = windowReader(job, window);
  let items: readonly DigestItem[] = [];
  let outcome: DigestOutcome;
  let previous: DraftBlob | null;
  let known: ReadonlySet<string> = new Set();
  try {
    previous = await loadDraft(job, claimed);
    if (previous === null) items = await readWindow();
    if (previous === null && items.length === 0) {
      outcome = { kind: "nothing", reason: "empty_window" };
    } else {
      const ctx: DigestContext = {
        now: () => rt.platform.clock.now(),
        deadline: at + rt.timing.issueLeaseMs - SETTLE_MARGIN_MS,
        lastAttempt: claimed.attempts >= rt.timing.issueAttempts,
        log: log.child({ attempt: claimed.attempts }),
        locale: rt.deployment.locale,
        timeZone: rt.deployment.timeZone,
        blobs: rt.platform.blobs,
        llm: digest.llm,
        original: originalReader(job),
        window: async () => {
          items = await readWindow();
          return items;
        },
      };
      outcome = await digest.digest.write(ctx, {
        window,
        items,
        draft: previous?.draft ?? null,
      });
    }
    if (outcome.kind === "issue") {
      known =
        items.length > 0
          ? new Set(items.map((item) => item.entry.id))
          : await linkable(
              rt.platform.store,
              window,
              parse(digestBodySchema, outcome.body, "digest body"),
            );
    }
  } catch (error) {
    await failWriting(job, claimed, error);
    return null;
  }
  const itemCount = items.length > 0 || previous === null ? items.length : claimed.itemCount;
  if (outcome.kind === "draft") return step(job, claimed, itemCount, previous, outcome.draft);

  const settledAt = now(rt);
  const common = {
    attempts: 0,
    itemCount,
    lastErrorCode: null,
    draftRef: null,
    updatedAt: settledAt,
    version: claimed.version + 1,
  };
  let next: Issue;
  if (outcome.kind === "nothing") {
    next = {
      ...claimed,
      ...common,
      state: "skipped",
      skippedReason: outcome.reason,
      wakeAt: null,
    };
    log.info("engine.digest.skipped", { reason: outcome.reason, items: itemCount });
  } else {
    let body;
    try {
      body = issueBody(outcome.body, known);
    } catch (error) {
      await failWriting(job, claimed, error);
      return null;
    }
    const sends = digest.digest.to !== undefined;
    next = {
      ...claimed,
      ...common,
      state: "written",
      body,
      model: outcome.model,
      promptHash: outcome.promptHash,
      inputHash: outcome.inputHash,
      evidenceRef: outcome.evidenceRef,
      usage: outcome.usage,
      writtenAt: settledAt,
      sendState: sends ? "pending" : null,
      wakeAt: sends ? Math.max(claimed.publishAt, settledAt) : null,
    };
    log.info("engine.digest.written", { items: itemCount, model: outcome.model });
  }
  let saved: boolean;
  try {
    saved = await stored("Settling the issue", () => save(job, next));
  } catch (error) {
    await failWriting(job, claimed, error);
    return null;
  }
  if (!saved) return null;
  await recordSuccess(rt, { subject: digest.digest.id, stage: "digest" });
  return next;
}

// Sends a written issue whose send is due, under the rules of a delivery: one attempt at a time,
// `sent` and `unknown` final, and an ambiguous send never retried.
async function send(job: Writing, issue: Issue): Promise<void> {
  const { rt, digest, log } = job;
  const to = digest.digest.to;
  const output = to === undefined ? undefined : rt.deployment.outputs[to];
  if (to === undefined || output?.digest === undefined) return;
  const stage = { subject: to, stage: "deliver" } as const;
  const at = now(rt);
  const next = { updatedAt: at, version: issue.version + 1 };

  if (issue.sendState === "sending") {
    if (issue.wakeAt === null || issue.wakeAt > at) return;
    // The send may have gone out, so it is never tried again.
    if (
      await save(job, {
        ...issue,
        ...next,
        sendState: "unknown",
        sendErrorCode: "send_lease_expired",
        wakeAt: null,
      })
    ) {
      await recordFailure(
        rt,
        stage,
        new AppError("outcome_unknown", `The send of ${issue.id} did not settle within its lease`),
      );
    }
    return;
  }
  if (issue.sendState !== "pending") return;
  if (at < issue.publishAt || (issue.wakeAt !== null && at < issue.wakeAt)) return;
  if (at >= issue.staleAt) {
    log.warn("engine.digest.expired");
    await save(job, { ...issue, ...next, sendState: "expired", wakeAt: null });
    return;
  }
  if (rt.platform.paused.notifications) {
    log.info("engine.digest.send_paused");
    return;
  }
  const claimed: Issue = {
    ...issue,
    ...next,
    sendState: "sending",
    sendAttempts: issue.sendAttempts + 1,
    wakeAt: at + rt.timing.sendLeaseMs,
  };
  if (!(await rt.platform.store.updateIssue(claimed))) return;

  const version = claimed.version + 1;
  try {
    const sent = await output.digest(
      issueMessage(rt.deployment, digest.digest, claimed),
      outputContext(rt, log),
    );
    const providerMessageId =
      typeof sent.providerMessageId === "string" && sent.providerMessageId !== ""
        ? sent.providerMessageId
        : null;
    if (
      await save(job, {
        ...claimed,
        version,
        updatedAt: now(rt),
        sendState: "sent",
        providerMessageId,
        sendErrorCode: null,
        wakeAt: null,
      })
    ) {
      log.info("engine.digest.sent", { output: to });
      await recordSuccess(rt, stage);
    }
  } catch (error) {
    const failure = asAppError(error);
    const failedAt = now(rt);
    const failed = { ...claimed, version, updatedAt: failedAt, sendErrorCode: failure.code };
    let after: Issue;
    if (failure.kind === "ambiguous") {
      after = { ...failed, sendState: "unknown", wakeAt: null };
    } else if (failure.kind === "retryable" && claimed.sendAttempts < rt.timing.sendAttempts) {
      after = {
        ...failed,
        sendState: "pending",
        wakeAt: failedAt + retryDelay(rt.timing.sendBackoffMs, claimed.sendAttempts, failure),
      };
    } else {
      after = { ...failed, sendState: "failed", wakeAt: null };
    }
    log.warn("engine.digest.send_failed", {
      code: failure.code,
      attempts: claimed.sendAttempts,
      state: after.sendState,
    });
    await save(job, after);
    await recordFailure(rt, stage, failure);
  }
}

/** The `digest` job: writes the issue when it is due for writing, then sends it when due. */
export async function digestJob(rt: Runtime, digestId: string, period: string): Promise<void> {
  const id = issueId(digestId, period);
  const log = rt.log.child({ job: "digest", issue: id });
  const digest = rt.digests.get(digestId);
  if (digest === undefined) {
    log.warn("engine.digest.unknown_digest");
    return;
  }
  const job: Writing = { rt, digest, log };
  let issue = await rt.platform.store.getIssue(id);
  if (issue === null) {
    log.warn("engine.digest.unknown_issue");
    return;
  }
  const at = now(rt);
  const writable =
    (issue.state === "queued" && (issue.wakeAt === null || issue.wakeAt <= at)) ||
    (issue.state === "writing" && issue.wakeAt !== null && issue.wakeAt <= at);
  if (writable) {
    issue = await write(job, issue);
    if (issue === null) return;
  }
  if (issue.state === "written") await send(job, issue);
}
