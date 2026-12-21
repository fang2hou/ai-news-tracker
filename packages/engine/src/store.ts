import type { Issue } from "./digest.ts";
import type {
  Delivery,
  Entry,
  Incident,
  IncidentKey,
  PollSchedule,
  Pulse,
  Reading,
  Verdict,
} from "./records.ts";

export interface TimelinePage {
  readonly entries: readonly Entry[];
  // Opaque to callers and private to the platform that produced it. Null on the last page.
  readonly cursor: string | null;
}

export type DeliveryClaim =
  | { readonly kind: "claimed"; readonly delivery: Delivery }
  // Another caller holds the route: a `sending` row exists.
  | { readonly kind: "busy" }
  // The route sent recently. `until` is when its pace window ends.
  | { readonly kind: "paced"; readonly until: number }
  // No pending row is due.
  | { readonly kind: "idle" };

/**
 * The fixed tables every deployment has. The store holds no policy: callers compute every
 * timestamp and every next state, and the store only guarantees the atomicity written on each
 * method. Unless a method says otherwise it is one key lookup, one conditional write, or one
 * bounded range query, so it fits SQL and a single key-value table with a few indexes alike.
 *
 * Bulk reads (getEntries, getReadings, listDeliveriesOf) are one store call per set of ids.
 * D1 uses one query per nonempty call. Key-value adapters without multi-key queries may
 * read each distinct key or partition with bounded concurrency, never a table scan.
 *
 * Rows are written and returned verbatim. A store never fills in `updatedAt` or `version`
 * except in the claim methods, which say exactly what they set.
 */
export interface EngineStore {
  /**
   * Insert-if-absent by `entry.id`: one conditional write. Returns true when it wrote the row,
   * false when a row with that id already existed, which is left untouched.
   */
  insertEntry(entry: Entry): Promise<boolean>;

  /** One key lookup. */
  getEntry(id: string): Promise<Entry | null>;

  /**
   * One bulk read: the entries with these ids, in no particular order, each once,
   * with missing ids left out.
   */
  getEntries(ids: readonly string[]): Promise<readonly Entry[]>;

  /**
   * Compare-and-set: one conditional write. Replaces the row with `next` only when the stored
   * `version` equals `next.version - 1`. Returns false, having written nothing, when the row is
   * missing or the version differs. The caller sets `next.updatedAt`.
   */
  updateEntry(next: Entry): Promise<boolean>;

  /**
   * One write that sets only `pulse`. It changes neither `version` nor `updatedAt` nor anything
   * else, so it never makes a concurrent `updateEntry` or `claimEntryForReading` fail. A missing
   * entry is ignored and nothing is created.
   */
  setEntryPulse(id: string, pulse: Pulse): Promise<void>;

  /**
   * Atomic claim for reading: one conditional write. Succeeds when the stored status is
   * `queued`, or is `reading` with `wakeAt <= lease.now` (an expired lease). On success it sets
   * `status = "reading"`, `attempts + 1`, `wakeAt = lease.until`, `updatedAt = lease.now` and
   * `version + 1`, changes nothing else, and returns the row as written. Returns null when the
   * row is missing or in any other state. Of two concurrent claims exactly one succeeds.
   */
  claimEntryForReading(
    id: string,
    lease: { readonly now: number; readonly until: number },
  ): Promise<Entry | null>;

  /**
   * One bounded range query: one source's entries with a non-null `wakeAt <= now`, in ascending
   * `wakeAt` order, at most `limit`. It is per source so that one source's backlog cannot crowd
   * another source out of the page.
   */
  listDueEntries(query: {
    readonly source: string;
    readonly now: number;
    readonly limit: number;
  }): Promise<readonly Entry[]>;

  /**
   * One bounded range query: entries with a non-null `listedAt`, whatever their status (an entry
   * being read again stays on the timeline), ordered by `listedAt` descending and then `id`
   * descending, optionally only one source's. `cursor` continues after the last entry of the
   * page that returned it. A cursor this store did not produce rejects with `AppError`
   * `invalid_data`.
   */
  listTimeline(query: {
    readonly source?: string;
    readonly limit: number;
    readonly cursor?: string;
  }): Promise<TimelinePage>;

  /**
   * Idempotent put by `reading.id`: one conditional write. The first reading stored under an id
   * wins and is never replaced. Returns true when this call stored it, false when one was
   * already there; the caller then uses the stored one.
   */
  putReading(reading: Reading): Promise<boolean>;

  /** One key lookup. */
  getReading(id: string): Promise<Reading | null>;

  /**
   * One bulk read: the readings with these ids, in no particular order, each once,
   * with missing ids left out.
   */
  getReadings(ids: readonly string[]): Promise<readonly Reading[]>;

  /**
   * Appends with `seq` one above the entry's highest, starting at 1, and returns the stored
   * verdict. Concurrent appends for one entry all succeed with distinct, gapless `seq` values.
   * This is the one write that may take two steps on a key-value table (read the last `seq`,
   * then insert on the condition that it is unused, retrying on conflict).
   */
  appendVerdict(verdict: Omit<Verdict, "seq">): Promise<Verdict>;

  /** One range query: all of an entry's verdicts in ascending `seq` order. */
  listVerdicts(entryId: string): Promise<readonly Verdict[]>;

  /**
   * Insert-if-absent by `delivery.id` with one exception: one conditional write. Writes the row
   * when no row with that id exists, or when the stored row is `skipped` and `delivery.state`
   * is `pending` (a promotion revives a skipped delivery). A stored row in any other state is
   * never touched. Returns whether it wrote.
   */
  insertDelivery(delivery: Delivery): Promise<boolean>;

  /**
   * Plans a settled delivery again for an operator's re-read: one conditional write. Replaces the
   * row with `next`, which is `pending`, only when the stored row is `sent`, `failed`, `unknown`
   * or `expired` and has the `state`, `attempts` and `updatedAt` of `previous`, so a concurrent
   * claim, settle or second plan makes it write nothing. Returns whether it wrote.
   */
  replanDelivery(previous: Delivery, next: Delivery): Promise<boolean>;

  /** One key lookup. */
  getDelivery(id: string): Promise<Delivery | null>;

  /** One range query: all of an entry's deliveries, in ascending `createdAt` order. */
  listDeliveries(entryId: string): Promise<readonly Delivery[]>;

  /** One bulk read: all deliveries of the distinct entry ids, in no particular order. */
  listDeliveriesOf(entryIds: readonly string[]): Promise<readonly Delivery[]>;

  /**
   * Atomic claim of the next delivery on a route. `route` is a route id. In this order:
   *
   * 1. A `sending` row on the route: returns `busy`.
   * 2. A `sent` or `unknown` row on the route with `updatedAt > now - paceMs`: returns `paced`
   *    with `until` = the newest such `updatedAt` plus `paceMs`. Dry-run rows count. With
   *    `paceMs` 0 this step never applies.
   * 3. Among the route's `pending` rows that are due (`notBefore` null or `<= now`), the one
   *    with the highest `tier`, then the lowest `createdAt`, then the lowest `id`: sets
   *    `state = "sending"`, `attempts + 1` and `updatedAt = now`, changes nothing else, and
   *    returns it as `claimed`.
   * 4. Otherwise returns `idle`.
   *
   * The store does not look at `expiresAt`; the caller settles a claimed row that has expired.
   *
   * The whole decision is atomic per route: two concurrent calls for one route never both
   * return `claimed`. This takes a few bounded queries and a conditional write, so a key-value
   * implementation needs a per-route slot written in the same transaction as the row.
   */
  claimNextDelivery(
    route: string,
    at: { readonly now: number; readonly paceMs: number },
  ): Promise<DeliveryClaim>;

  /**
   * Compare-and-set settle: one conditional write. Replaces the row with `next` only when the
   * stored row is `sending` with the same `attempts` as `next`, so a sender that lost its lease
   * and a later attempt cannot overwrite each other. `next.state` is never `sending`. Returns
   * false, having written nothing, when the condition does not hold.
   */
  settleDelivery(next: Delivery): Promise<boolean>;

  /**
   * One bounded range query: a route's `sending` rows with `updatedAt <= before`, oldest first,
   * at most `limit`. The caller settles them `unknown`.
   */
  listStaleSending(query: {
    readonly route: string;
    readonly before: number;
    readonly limit: number;
  }): Promise<readonly Delivery[]>;

  /**
   * Claims a source's poll slot so that overlapping ticks poll once: one conditional write.
   * Succeeds when the source has no schedule row yet, or when `nextPollAt <= lease.now` and
   * `claimedUntil` is null or `<= lease.now`. On success it sets `claimedUntil = lease.until`,
   * creating the row with `nextPollAt = lease.now`, `lastPolledAt = null` and
   * `consecutiveFailures = 0` if it was missing, and returns the row as written. Returns null
   * when the slot is not due or is held.
   */
  claimPoll(
    source: string,
    lease: { readonly now: number; readonly until: number },
  ): Promise<PollSchedule | null>;

  /**
   * Records a poll result: one write. Sets `lastPolledAt = result.at` and
   * `nextPollAt = result.nextPollAt`, clears `claimedUntil`, and sets `consecutiveFailures` to
   * 0 when `result.ok`, otherwise adds 1 to it. Creates the row if it is missing.
   */
  recordPoll(
    source: string,
    result: { readonly ok: boolean; readonly at: number; readonly nextPollAt: number },
  ): Promise<void>;

  /** One key lookup. */
  getSchedule(source: string): Promise<PollSchedule | null>;

  /**
   * Records a failure for (subject, stage): one write. When no incident is open it opens one
   * with `openedAt = failure.at`, `failures = 1` and `announcedAt = null` and returns
   * `opened: true`. Otherwise it adds 1 to `failures`, leaves `announcedAt` as it is and returns
   * `opened: false`. Either way it sets `lastFailedAt`, `lastErrorCode` and `lastMessage` and
   * returns the incident as written. Of concurrent first failures exactly one sees
   * `opened: true`.
   */
  recordFailure(
    key: IncidentKey,
    failure: { readonly at: number; readonly code: string; readonly message: string },
  ): Promise<{ readonly incident: Incident; readonly opened: boolean }>;

  /**
   * Records a success for (subject, stage): one write. Removes the open incident and returns
   * it, or returns null when none was open. Of concurrent successes at most one gets the
   * incident.
   */
  recordSuccess(key: IncidentKey): Promise<Incident | null>;

  /**
   * Marks the open incident for (subject, stage) as announced, so that it is announced once: one
   * conditional write. Sets `announcedAt = mark.at` only when an incident is open, its
   * `openedAt` equals `mark.openedAt` (it is the same incident, not a later one) and its
   * `announcedAt` is null. Returns whether it wrote. Of concurrent marks at most one wins.
   */
  markIncidentAnnounced(
    key: IncidentKey,
    mark: { readonly openedAt: number; readonly at: number },
  ): Promise<boolean>;

  /**
   * All open incidents, ordered by `openedAt`, then `subject`, then `stage`, ascending. There is
   * at most one per subject and stage, so a deployment has a few per source and per output.
   */
  listOpenIncidents(): Promise<readonly Incident[]>;

  /**
   * Insert-if-absent by `issue.id`: one conditional write. Returns true when it wrote the row,
   * false when an issue with that id already existed, which is left untouched.
   */
  insertIssue(issue: Issue): Promise<boolean>;

  /** One key lookup. */
  getIssue(id: string): Promise<Issue | null>;

  /**
   * Compare-and-set: one conditional write. Replaces the row with `next` only when the stored
   * `version` equals `next.version - 1`. Returns false, having written nothing, otherwise.
   */
  updateIssue(next: Issue): Promise<boolean>;

  /**
   * One bounded range query: issues with a non-null `wakeAt <= now`, in ascending `wakeAt` order,
   * at most `limit`.
   */
  listDueIssues(query: { readonly now: number; readonly limit: number }): Promise<readonly Issue[]>;

  /**
   * One bounded range query: one digest's `written` issues with `publishAt <= now`, newest period
   * first, at most `limit`, only those whose period is before `before` when it is given.
   */
  listIssues(query: {
    readonly digest: string;
    readonly now: number;
    readonly limit: number;
    readonly before?: string;
  }): Promise<readonly Issue[]>;
}
