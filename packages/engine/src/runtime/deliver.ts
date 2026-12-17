import { AppError } from "@tracker/kernel";
import type { Logger } from "@tracker/kernel";

import type { Document } from "../document.ts";
import type { Output, OutputMessage, Route } from "../output.ts";
import type { Delivery, Entry } from "../records.ts";
import { assetUrl, entryUrl } from "../site.ts";
import { recordFailure, recordSuccess } from "./incidents.ts";
import { asAppError, now, outputContext, retryDelay } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";

const MINUTE = 60_000;
// The longest wait put on a paced route's next deliver message; the tick covers anything longer.
const MAX_PACE_DELAY_SECONDS = 900;
// A route has at most one sending row, since a claim finds it busy.
const STALE_LIMIT = 10;

interface Delivering {
  readonly rt: Runtime;
  readonly route: Route;
  readonly id: string;
  readonly output: Output;
  readonly log: Logger;
}

// False when the row was settled by someone else, which means this handler lost its claim: it
// then sends nothing more.
async function settle(job: Delivering, next: Delivery): Promise<boolean> {
  if (await job.rt.platform.store.settleDelivery(next)) return true;
  job.log.warn("engine.deliver.settle_lost", { delivery: next.id, state: next.state });
  return false;
}

async function settleStale(job: Delivering, at: number): Promise<void> {
  const { rt, route, id } = job;
  const stale = await rt.platform.store.listStaleSending({
    route: id,
    before: at - rt.timing.sendLeaseMs,
    limit: STALE_LIMIT,
  });
  for (const row of stale) {
    // The send may have gone out, so it is never tried again.
    const next: Delivery = {
      ...row,
      state: "unknown",
      lastErrorCode: "send_lease_expired",
      updatedAt: at,
    };
    // Another handler sweeping the same route may have settled it first.
    if (!(await rt.platform.store.settleDelivery(next))) continue;
    job.log.warn("engine.deliver.lease_expired", { delivery: row.id });
    await recordFailure(
      rt,
      { subject: route.to, stage: "deliver" },
      new AppError("outcome_unknown", `A send on ${id} did not settle within its lease`),
    );
  }
}

function message(job: Delivering, entry: Entry, document: Document, row: Delivery): OutputMessage {
  return {
    entry: {
      id: entry.id,
      source: entry.source,
      url: entry.url,
      title: entry.title,
      tags: entry.tags,
      publishedAt: entry.publishedAt,
    },
    origin: {
      name: entry.origin.name,
      iconUrl:
        entry.origin.icon === null
          ? null
          : assetUrl(job.rt.deployment.siteOrigin, entry.origin.icon),
    },
    document,
    tier: entry.tier ?? row.tier,
    detailUrl: entryUrl(job.rt.deployment.siteOrigin, entry.id),
    updated: row.reread?.updated ?? false,
  };
}

// Settles one claimed row. Returns whether the handler may claim the next one.
async function sendOne(job: Delivering, row: Delivery): Promise<boolean> {
  const { rt, route } = job;
  const { store } = rt.platform;
  // A deliver incident is the output's: every route to it shares one.
  const stage = { subject: route.to, stage: "deliver" } as const;
  const at = now(rt);
  // Time behind a pace window counts toward a delivery's life.
  if (at >= row.expiresAt) {
    return settle(job, { ...row, state: "expired", updatedAt: at });
  }

  const entry = await store.getEntry(row.entryId);
  const readingId = entry?.readingId ?? null;
  const document =
    readingId === null ? null : ((await store.getReading(readingId))?.document ?? null);
  // An operator who asked to send anyway set the delivery's life without the deadline.
  if (route.deadline !== undefined && entry !== null && row.reread?.mode !== "send") {
    const expiresAt = Math.min(row.expiresAt, route.deadline(entry));
    const sendingAt = now(rt);
    if (sendingAt >= expiresAt)
      return settle(job, { ...row, state: "expired", expiresAt, updatedAt: sendingAt });
  }
  if (entry === null || document === null) {
    const settled = await settle(job, {
      ...row,
      state: "failed",
      lastErrorCode: "no_document",
      updatedAt: at,
    });
    await recordFailure(
      rt,
      stage,
      new AppError("not_found", `The entry ${row.entryId} has no document`),
    );
    return settled;
  }

  // A dry run never calls the output, so it says nothing about the output's health.
  if (row.dryRun) {
    return settle(job, {
      ...row,
      state: "sent",
      providerMessageId: null,
      lastErrorCode: null,
      updatedAt: at,
    });
  }

  let providerMessageId: string | null;
  try {
    const sent = await job.output.send(
      message(job, entry, document, row),
      outputContext(rt, job.log),
    );
    providerMessageId =
      typeof sent.providerMessageId === "string" && sent.providerMessageId !== ""
        ? sent.providerMessageId
        : null;
  } catch (error) {
    const failure = asAppError(error);
    const failedAt = now(rt);
    const failed = { ...row, lastErrorCode: failure.code, updatedAt: failedAt };
    let next: Delivery;
    if (failure.kind === "ambiguous") {
      // It may have been delivered: never again, and the route waits one pace interval.
      next = { ...failed, state: "unknown" };
    } else if (failure.kind === "retryable" && row.attempts < rt.timing.sendAttempts) {
      const notBefore = failedAt + retryDelay(rt.timing.sendBackoffMs, row.attempts, failure);
      next = { ...failed, state: "pending", notBefore };
    } else {
      next = { ...failed, state: "failed" };
    }
    job.log.warn("engine.deliver.failed", {
      delivery: row.id,
      code: failure.code,
      attempts: row.attempts,
      state: next.state,
    });
    await settle(job, next);
    await recordFailure(rt, stage, failure);
    // An output that just failed is not handed the next row in the same run.
    return false;
  }
  const settled = await settle(job, {
    ...row,
    state: "sent",
    providerMessageId,
    lastErrorCode: null,
    updatedAt: now(rt),
  });
  await recordSuccess(rt, stage);
  return settled;
}

export async function deliver(rt: Runtime, id: string): Promise<void> {
  const log = rt.log.child({ job: "deliver", route: id });
  const route = rt.routes.get(id);
  if (route === undefined) {
    log.warn("engine.deliver.unknown_route");
    return;
  }
  if (rt.platform.paused.notifications) {
    log.info("engine.deliver.paused");
    return;
  }
  const output = rt.deployment.outputs[route.to];
  if (output === undefined) throw new AppError("internal", `The route ${id} has no output`);
  const job: Delivering = { rt, route, id, output, log };

  const started = now(rt);
  await settleStale(job, started);

  const paceMs = (route.paceMinutes ?? 0) * MINUTE;
  const deadline = started + rt.timing.sendLeaseMs;
  while (now(rt) < deadline) {
    const at = now(rt);
    const claim = await rt.platform.store.claimNextDelivery(id, { now: at, paceMs });
    if (claim.kind === "busy" || claim.kind === "idle") return;
    if (claim.kind === "paced") {
      const delaySeconds = Math.min(Math.ceil((claim.until - at) / 1000), MAX_PACE_DELAY_SECONDS);
      await rt.platform.queue.send({ kind: "deliver", route: id }, { delaySeconds });
      return;
    }
    if (!(await sendOne(job, claim.delivery))) return;
  }
}
