import { openIssue, wakeIssues } from "./digest.ts";
import { announceOpenIncidents } from "./incidents.ts";
import { asAppError, now } from "./runtime.ts";
import type { EngineSource, Runtime } from "./runtime.ts";

async function claimPoll(rt: Runtime, source: EngineSource, at: number): Promise<void> {
  const claim = await rt.platform.store.claimPoll(source.id, {
    now: at,
    until: at + rt.timing.pollLeaseMs,
  });
  if (claim !== null) await rt.platform.queue.send({ kind: "poll", source: source.id });
}

// Releases lost first reads, expired leases, retries and revisions, a bounded number per source.
async function releaseDue(rt: Runtime, source: EngineSource, at: number): Promise<void> {
  const due = await rt.platform.store.listDueEntries({
    source: source.id,
    now: at,
    limit: rt.timing.dueReadsPerTick,
  });
  for (const entry of due) await rt.platform.queue.send({ kind: "read", entry: entry.id });
}

/**
 * One scheduler beat. The store is the source of truth and a message only a wake-up, so the
 * tick rediscovers whatever work a lost message left behind. Each part runs for one source or
 * one route on its own: one failing never prevents the others.
 */
export async function tick(rt: Runtime): Promise<void> {
  const at = now(rt);
  const parts: { readonly name: string; readonly run: () => Promise<void> }[] = [];
  for (const source of rt.sources.values()) {
    if (source.pollEveryMinutes !== null) {
      parts.push({ name: `poll ${source.id}`, run: () => claimPoll(rt, source, at) });
    }
    parts.push({ name: `release ${source.id}`, run: () => releaseDue(rt, source, at) });
  }
  for (const route of rt.routes.keys()) {
    parts.push({
      name: `deliver ${route}`,
      run: () => rt.platform.queue.send({ kind: "deliver", route }),
    });
  }
  for (const { digest } of rt.digests.values()) {
    parts.push({ name: `digest ${digest.id}`, run: () => openIssue(rt, digest, at) });
  }
  if (rt.digests.size > 0) parts.push({ name: "issues", run: () => wakeIssues(rt, at) });
  parts.push({ name: "incidents", run: () => announceOpenIncidents(rt) });

  const results = await Promise.allSettled(parts.map(async (part) => part.run()));
  results.forEach((result, index) => {
    if (result.status === "fulfilled") return;
    const failure = asAppError(result.reason);
    rt.log.error("engine.tick.failed", {
      part: parts[index]?.name,
      code: failure.code,
      message: failure.message,
    });
  });
}
