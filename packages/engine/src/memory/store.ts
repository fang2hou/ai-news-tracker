import { AppError, parse } from "@tracker/kernel";

import { issueSchema } from "../digest.ts";
import type { Issue } from "../digest.ts";
import {
  deliverySchema,
  entrySchema,
  incidentSchema,
  pollScheduleSchema,
  pulseSchema,
  readingSchema,
  verdictSchema,
} from "../records.ts";
import type {
  Delivery,
  Entry,
  Incident,
  IncidentKey,
  PollSchedule,
  Reading,
  Verdict,
} from "../records.ts";
import type { DeliveryClaim, EngineStore } from "../store.ts";

const CURSOR = /^(\d+):([0-9a-f]{64})$/u;

function encodeCursor(entry: Entry): string {
  return `${entry.listedAt ?? 0}:${entry.id}`;
}

function decodeCursor(cursor: string): { readonly listedAt: number; readonly id: string } {
  const match = CURSOR.exec(cursor);
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new AppError("invalid_data", "Invalid timeline cursor");
  }
  return { listedAt: Number(match[1]), id: match[2] };
}

const REPLANNABLE: ReadonlySet<Delivery["state"]> = new Set([
  "sent",
  "failed",
  "unknown",
  "expired",
]);

function byIdAscending(a: { readonly id: string }, b: { readonly id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function copy<T>(value: T): T {
  return structuredClone(value);
}

function incidentKey(key: IncidentKey): string {
  return JSON.stringify([key.subject, key.stage]);
}

/**
 * The reference `EngineStore`. Every method does all of its work before its first `await`, so
 * each call is atomic with respect to every other call, as the contract requires of a real
 * store. Rows are validated on the way in and copied on the way in and out, so a caller can
 * never change a stored row by mutating an object.
 */
export function memoryStore(): EngineStore {
  const entries = new Map<string, Entry>();
  const readings = new Map<string, Reading>();
  const verdicts = new Map<string, Verdict[]>();
  const deliveries = new Map<string, Delivery>();
  const schedules = new Map<string, PollSchedule>();
  const incidents = new Map<string, Incident>();
  const issues = new Map<string, Issue>();

  const onRoute = (route: string): Delivery[] =>
    [...deliveries.values()].filter((delivery) => delivery.route === route);

  return {
    async insertEntry(entry) {
      const row = parse(entrySchema, entry, "entry");
      if (entries.has(row.id)) return copy(false);
      entries.set(row.id, copy(row));
      return copy(true);
    },

    async getEntry(id) {
      return copy(entries.get(id) ?? null);
    },

    async getEntries(ids) {
      return copy([...new Set(ids)].flatMap((id) => entries.get(id) ?? []));
    },

    async updateEntry(next) {
      const row = parse(entrySchema, next, "entry");
      const stored = entries.get(row.id);
      if (stored?.version !== row.version - 1) return copy(false);
      entries.set(row.id, copy(row));
      return copy(true);
    },

    async setEntryPulse(id, pulse) {
      const value = parse(pulseSchema, pulse, "entry pulse");
      const stored = entries.get(id);
      if (stored !== undefined) entries.set(id, { ...stored, pulse: copy(value) });
    },

    async claimEntryForReading(id, lease) {
      const stored = entries.get(id);
      const claimable =
        stored !== undefined &&
        (stored.status === "queued" ||
          (stored.status === "reading" && stored.wakeAt !== null && stored.wakeAt <= lease.now));
      if (!claimable) return copy(null);
      const row: Entry = {
        ...stored,
        status: "reading",
        attempts: stored.attempts + 1,
        wakeAt: lease.until,
        updatedAt: lease.now,
        version: stored.version + 1,
      };
      entries.set(id, row);
      return copy(row);
    },

    async listDueEntries({ source, now, limit }) {
      const due = [...entries.values()]
        .filter((entry) => entry.source === source && entry.wakeAt !== null && entry.wakeAt <= now)
        .toSorted((a, b) => (a.wakeAt ?? 0) - (b.wakeAt ?? 0) || byIdAscending(a, b))
        .slice(0, limit);
      return copy(due);
    },

    async listTimeline({ source, limit, cursor }) {
      const after = cursor === undefined ? null : decodeCursor(cursor);
      const listed = [...entries.values()]
        .filter(
          (entry) =>
            entry.listedAt !== null &&
            (source === undefined || entry.source === source) &&
            (after === null ||
              entry.listedAt < after.listedAt ||
              (entry.listedAt === after.listedAt && entry.id < after.id)),
        )
        .toSorted((a, b) => (b.listedAt ?? 0) - (a.listedAt ?? 0) || byIdAscending(b, a));
      const page = listed.slice(0, limit);
      const last = page.at(-1);
      return copy({
        entries: page,
        cursor: listed.length > page.length && last !== undefined ? encodeCursor(last) : null,
      });
    },

    async putReading(reading) {
      const row = parse(readingSchema, reading, "reading");
      if (readings.has(row.id)) return copy(false);
      readings.set(row.id, copy(row));
      return copy(true);
    },

    async getReading(id) {
      return copy(readings.get(id) ?? null);
    },

    async getReadings(ids) {
      return copy([...new Set(ids)].flatMap((id) => readings.get(id) ?? []));
    },

    async appendVerdict(verdict) {
      const list = verdicts.get(verdict.entryId) ?? [];
      const row = parse(verdictSchema, { ...verdict, seq: list.length + 1 }, "verdict");
      verdicts.set(row.entryId, [...list, copy(row)]);
      return copy(row);
    },

    async listVerdicts(entryId) {
      return copy(verdicts.get(entryId) ?? []);
    },

    async insertDelivery(delivery) {
      const row = parse(deliverySchema, delivery, "delivery");
      const stored = deliveries.get(row.id);
      const writes =
        stored === undefined || (stored.state === "skipped" && row.state === "pending");
      if (!writes) return copy(false);
      deliveries.set(row.id, copy(row));
      return copy(true);
    },

    async replanDelivery(previous, next) {
      const row = parse(deliverySchema, next, "delivery");
      if (row.state !== "pending" || row.id !== previous.id) {
        throw new AppError("internal", "A delivery is planned again as pending, under its own id");
      }
      const stored = deliveries.get(row.id);
      const writes =
        stored !== undefined &&
        REPLANNABLE.has(stored.state) &&
        stored.state === previous.state &&
        stored.attempts === previous.attempts &&
        stored.updatedAt === previous.updatedAt;
      if (!writes) return copy(false);
      deliveries.set(row.id, copy(row));
      return copy(true);
    },

    async getDelivery(id) {
      return copy(deliveries.get(id) ?? null);
    },

    async listDeliveriesOf(entryIds) {
      const wanted = new Set(entryIds);
      return copy([...deliveries.values()].filter((delivery) => wanted.has(delivery.entryId)));
    },

    async listDeliveries(entryId) {
      const rows = [...deliveries.values()]
        .filter((delivery) => delivery.entryId === entryId)
        .toSorted((a, b) => a.createdAt - b.createdAt || byIdAscending(a, b));
      return copy(rows);
    },

    async claimNextDelivery(route, { now, paceMs }): Promise<DeliveryClaim> {
      const rows = onRoute(route);
      if (rows.some((delivery) => delivery.state === "sending")) return copy({ kind: "busy" });

      if (paceMs > 0) {
        const recent = rows
          .filter(
            (delivery) =>
              (delivery.state === "sent" || delivery.state === "unknown") &&
              delivery.updatedAt > now - paceMs,
          )
          .map((delivery) => delivery.updatedAt);
        if (recent.length > 0) return copy({ kind: "paced", until: Math.max(...recent) + paceMs });
      }

      const next = rows
        .filter(
          (delivery) =>
            delivery.state === "pending" &&
            (delivery.notBefore === null || delivery.notBefore <= now),
        )
        .toSorted((a, b) => b.tier - a.tier || a.createdAt - b.createdAt || byIdAscending(a, b))
        .at(0);
      if (next === undefined) return copy({ kind: "idle" });

      const claimed: Delivery = {
        ...next,
        state: "sending",
        attempts: next.attempts + 1,
        updatedAt: now,
      };
      deliveries.set(claimed.id, claimed);
      return copy({ kind: "claimed", delivery: claimed });
    },

    async settleDelivery(next) {
      const row = parse(deliverySchema, next, "delivery");
      if (row.state === "sending") {
        throw new AppError("internal", "A delivery cannot be settled as sending");
      }
      const stored = deliveries.get(row.id);
      if (stored?.state !== "sending" || stored.attempts !== row.attempts) return copy(false);
      deliveries.set(row.id, copy(row));
      return copy(true);
    },

    async listStaleSending({ route, before, limit }) {
      const stale = onRoute(route)
        .filter((delivery) => delivery.state === "sending" && delivery.updatedAt <= before)
        .toSorted((a, b) => a.updatedAt - b.updatedAt || byIdAscending(a, b))
        .slice(0, limit);
      return copy(stale);
    },

    async claimPoll(source, lease) {
      const stored = schedules.get(source);
      const free =
        stored === undefined ||
        (stored.nextPollAt <= lease.now &&
          (stored.claimedUntil === null || stored.claimedUntil <= lease.now));
      if (!free) return copy(null);
      const row = parse(
        pollScheduleSchema,
        stored === undefined
          ? {
              source,
              nextPollAt: lease.now,
              claimedUntil: lease.until,
              lastPolledAt: null,
              consecutiveFailures: 0,
            }
          : { ...stored, claimedUntil: lease.until },
        "poll schedule",
      );
      schedules.set(source, row);
      return copy(row);
    },

    async recordPoll(source, result) {
      const stored = schedules.get(source);
      const failures = stored?.consecutiveFailures ?? 0;
      const row = parse(
        pollScheduleSchema,
        {
          source,
          nextPollAt: result.nextPollAt,
          claimedUntil: null,
          lastPolledAt: result.at,
          consecutiveFailures: result.ok ? 0 : failures + 1,
        },
        "poll schedule",
      );
      schedules.set(source, row);
      return;
    },

    async getSchedule(source) {
      return copy(schedules.get(source) ?? null);
    },

    async recordFailure(key, failure) {
      const id = incidentKey(key);
      const open = incidents.get(id);
      const incident = parse(
        incidentSchema,
        {
          subject: key.subject,
          stage: key.stage,
          openedAt: open?.openedAt ?? failure.at,
          lastFailedAt: failure.at,
          failures: (open?.failures ?? 0) + 1,
          lastErrorCode: failure.code,
          lastMessage: failure.message,
          announcedAt: open?.announcedAt ?? null,
        },
        "incident",
      );
      incidents.set(id, incident);
      return copy({ incident, opened: open === undefined });
    },

    async recordSuccess(key) {
      const id = incidentKey(key);
      const open = incidents.get(id) ?? null;
      incidents.delete(id);
      return copy(open);
    },

    async markIncidentAnnounced(key, mark) {
      const id = incidentKey(key);
      const open = incidents.get(id);
      if (open?.openedAt !== mark.openedAt || open.announcedAt !== null) return copy(false);
      incidents.set(id, parse(incidentSchema, { ...open, announcedAt: mark.at }, "incident"));
      return copy(true);
    },

    async listOpenIncidents() {
      const open = [...incidents.values()].toSorted(
        (a, b) =>
          a.openedAt - b.openedAt ||
          (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0) ||
          (a.stage < b.stage ? -1 : a.stage > b.stage ? 1 : 0),
      );
      return copy(open);
    },

    async insertIssue(issue) {
      const row = parse(issueSchema, issue, "issue");
      if (issues.has(row.id)) return copy(false);
      issues.set(row.id, copy(row));
      return copy(true);
    },

    async getIssue(id) {
      return copy(issues.get(id) ?? null);
    },

    async updateIssue(next) {
      const row = parse(issueSchema, next, "issue");
      const stored = issues.get(row.id);
      if (stored?.version !== row.version - 1) return copy(false);
      issues.set(row.id, copy(row));
      return copy(true);
    },

    async listDueIssues({ now, limit }) {
      const due = [...issues.values()]
        .filter((issue) => issue.wakeAt !== null && issue.wakeAt <= now)
        .toSorted((a, b) => (a.wakeAt ?? 0) - (b.wakeAt ?? 0) || byIdAscending(a, b));
      return copy(due.slice(0, limit));
    },

    async listIssues({ digest, now, limit, before }) {
      const listed = [...issues.values()]
        .filter(
          (issue) =>
            issue.digest === digest &&
            issue.state === "written" &&
            issue.publishAt <= now &&
            (before === undefined || issue.period < before),
        )
        .toSorted((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
      return copy(listed.slice(0, limit));
    },
  };
}
