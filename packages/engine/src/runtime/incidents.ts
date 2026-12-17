import type { Output } from "../output.ts";
import type { Incident, IncidentKey, Stage } from "../records.ts";
import { asAppError, now, outputContext } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";

const ANNOUNCE_AFTER_FAILURES = 3;
const ANNOUNCE_AFTER_MS = 30 * 60_000;

type Notice = Parameters<NonNullable<Output["notice"]>>[0];

const ACTIVITY: Readonly<Record<Stage, (subject: string) => string>> = {
  poll: (subject) => `Polling the source ${subject}`,
  read: (subject) => `Reading entries of the source ${subject}`,
  deliver: (subject) => `Delivering to the output ${subject}`,
  digest: (subject) => `Writing the digest ${subject}`,
};

function activity(incident: Incident): string {
  return ACTIVITY[incident.stage](incident.subject);
}

function iso(at: number): string {
  return new Date(at).toISOString();
}

// Operator text, in English like the logs. It names the error code only: a message can carry
// details that do not belong in a chat.
function problem(incident: Incident): Notice {
  return {
    severity: "problem",
    title: `${activity(incident)} is failing`,
    body: [
      `${incident.failures} consecutive failures since ${iso(incident.openedAt)}.`,
      `Last error: ${incident.lastErrorCode} at ${iso(incident.lastFailedAt)}.`,
    ].join("\n"),
  };
}

function recovered(incident: Incident, at: number): Notice {
  return {
    severity: "recovered",
    title: `${activity(incident)} has recovered`,
    body: `It failed ${incident.failures} times from ${iso(incident.openedAt)} and recovered at ${iso(at)}.`,
  };
}

async function notify(rt: Runtime, notice: Notice): Promise<void> {
  const maintainer = rt.deployment.maintainer;
  if (maintainer?.notice === undefined) return;
  const log = rt.log.child({ part: "maintainer" });
  try {
    await maintainer.notice(notice, outputContext(rt, log));
  } catch (error) {
    // The incident stays on the status page; a broken maintainer channel must not fail the job.
    log.error("engine.maintainer.notice_failed", {
      severity: notice.severity,
      code: asAppError(error).code,
    });
  }
}

/**
 * Announces an open incident once it has failed three times in a row or stayed open thirty
 * minutes. The store's mark makes this happen once per incident, whoever gets there first.
 */
export async function announceIfDue(rt: Runtime, incident: Incident): Promise<void> {
  if (rt.deployment.maintainer === undefined || incident.announcedAt !== null) return;
  const at = now(rt);
  const due =
    incident.failures >= ANNOUNCE_AFTER_FAILURES || at - incident.openedAt >= ANNOUNCE_AFTER_MS;
  if (!due) return;
  const key = { subject: incident.subject, stage: incident.stage };
  if (!(await rt.platform.store.markIncidentAnnounced(key, { openedAt: incident.openedAt, at }))) {
    return;
  }
  await notify(rt, problem({ ...incident, announcedAt: at }));
}

export async function recordFailure(rt: Runtime, key: IncidentKey, error: unknown): Promise<void> {
  const failure = asAppError(error);
  const { incident } = await rt.platform.store.recordFailure(key, {
    at: now(rt),
    code: failure.code,
    message: failure.message,
  });
  await announceIfDue(rt, incident);
}

export async function recordSuccess(rt: Runtime, key: IncidentKey): Promise<void> {
  const cleared = await rt.platform.store.recordSuccess(key);
  // Only the caller that cleared the incident gets it back, so the recovery is announced once.
  if (cleared !== null && cleared.announcedAt !== null) {
    await notify(rt, recovered(cleared, now(rt)));
  }
}

function known(rt: Runtime, key: IncidentKey): boolean {
  if (key.stage === "deliver") return Object.hasOwn(rt.deployment.outputs, key.subject);
  if (key.stage === "digest") return rt.digests.has(key.subject);
  return rt.sources.has(key.subject);
}

// The tick's check, for an incident that stays open without failing again.
export async function announceOpenIncidents(rt: Runtime): Promise<void> {
  if (rt.deployment.maintainer === undefined) return;
  for (const incident of await rt.platform.store.listOpenIncidents()) {
    // A source or output removed from the deployment never recovers; it is not announced.
    if (known(rt, incident)) await announceIfDue(rt, incident);
  }
}
