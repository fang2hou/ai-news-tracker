import { AppError, parse } from "@tracker/kernel";
import {
  deliverySchema,
  entrySchema,
  issueSchema,
  incidentSchema,
  pollScheduleSchema,
  pulseSchema,
  readingSchema,
  verdictSchema,
} from "@tracker/engine";
import type {
  Delivery,
  DeliveryClaim,
  EngineStore,
  Entry,
  Incident,
  Issue,
  PollSchedule,
  Reading,
  Verdict,
} from "@tracker/engine";

import type { SqlDriver, SqlRow, SqlValue } from "./sql.ts";

type Columns<T> = readonly (readonly [column: string, value: (row: T) => SqlValue])[];

const json = (value: unknown): string => JSON.stringify(value);
const unjson = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value);
const unjsonOrNull = (value: unknown): unknown => (value === null ? null : unjson(value));

const ENTRY: Columns<Entry> = [
  ["id", (e) => e.id],
  ["source", (e) => e.source],
  ["key", (e) => e.key],
  ["url", (e) => e.url],
  ["title", (e) => e.title],
  ["published_at", (e) => e.publishedAt],
  ["tags", (e) => json(e.tags)],
  ["facts", (e) => json(e.facts)],
  ["origin_name", (e) => e.origin.name],
  ["origin_icon", (e) => e.origin.icon],
  ["figure", (e) => e.figure],
  ["pulse", (e) => (e.pulse === null ? null : json(e.pulse))],
  ["revision", (e) => e.revision],
  ["read_revision", (e) => e.readRevision],
  ["status", (e) => e.status],
  ["outcome", (e) => e.outcome],
  ["tier", (e) => e.tier],
  ["reading_id", (e) => e.readingId],
  ["listed_at", (e) => e.listedAt],
  ["attempts", (e) => e.attempts],
  ["wake_at", (e) => e.wakeAt],
  ["first_seen_at", (e) => e.firstSeenAt],
  ["updated_at", (e) => e.updatedAt],
  ["version", (e) => e.version],
  ["reread", (e) => (e.reread === null ? null : json(e.reread))],
];

const READING: Columns<Reading> = [
  ["id", (r) => r.id],
  ["entry_id", (r) => r.entryId],
  ["revision", (r) => r.revision],
  ["input_hash", (r) => r.inputHash],
  ["prompt_hash", (r) => r.promptHash],
  ["model", (r) => r.model],
  ["document", (r) => (r.document === null ? null : json(r.document))],
  ["judgment", (r) => json(r.judgment)],
  ["nothing_reason", (r) => r.nothingReason],
  ["evidence_ref", (r) => r.evidenceRef],
  ["usage", (r) => (r.usage === null ? null : json(r.usage))],
  ["created_at", (r) => r.createdAt],
];

const DELIVERY: Columns<Delivery> = [
  ["id", (d) => d.id],
  ["entry_id", (d) => d.entryId],
  ["output", (d) => d.output],
  ["route", (d) => d.route],
  ["tier", (d) => d.tier],
  ["state", (d) => d.state],
  ["skipped_reason", (d) => d.skippedReason],
  ["attempts", (d) => d.attempts],
  ["not_before", (d) => d.notBefore],
  ["expires_at", (d) => d.expiresAt],
  ["dry_run", (d) => (d.dryRun ? 1 : 0)],
  ["provider_message_id", (d) => d.providerMessageId],
  ["last_error_code", (d) => d.lastErrorCode],
  ["created_at", (d) => d.createdAt],
  ["updated_at", (d) => d.updatedAt],
  ["reread", (d) => (d.reread === null ? null : json(d.reread))],
];

const ISSUE: Columns<Issue> = [
  ["id", (i) => i.id],
  ["digest", (i) => i.digest],
  ["period", (i) => i.period],
  ["window_start", (i) => i.windowStart],
  ["window_end", (i) => i.windowEnd],
  ["publish_at", (i) => i.publishAt],
  ["stale_at", (i) => i.staleAt],
  ["state", (i) => i.state],
  ["attempts", (i) => i.attempts],
  ["wake_at", (i) => i.wakeAt],
  ["body", (i) => (i.body === null ? null : json(i.body))],
  ["skipped_reason", (i) => i.skippedReason],
  ["item_count", (i) => i.itemCount],
  ["model", (i) => i.model],
  ["prompt_hash", (i) => i.promptHash],
  ["input_hash", (i) => i.inputHash],
  ["evidence_ref", (i) => i.evidenceRef],
  ["usage", (i) => (i.usage === null ? null : json(i.usage))],
  ["written_at", (i) => i.writtenAt],
  ["last_error_code", (i) => i.lastErrorCode],
  ["draft_ref", (i) => i.draftRef],
  ["send_state", (i) => i.sendState],
  ["send_attempts", (i) => i.sendAttempts],
  ["provider_message_id", (i) => i.providerMessageId],
  ["send_error_code", (i) => i.sendErrorCode],
  ["created_at", (i) => i.createdAt],
  ["updated_at", (i) => i.updatedAt],
  ["version", (i) => i.version],
];

const names = <T>(columns: Columns<T>): string => columns.map(([name]) => name).join(", ");
const values = <T>(columns: Columns<T>, row: T): SqlValue[] =>
  columns.map(([, value]) => value(row));
// `?1, ?2, …`: numbered so a statement can name a value twice and add parameters after these.
const slots = <T>(columns: Columns<T>): string => columns.map((_, i) => `?${i + 1}`).join(", ");
const assignments = <T>(columns: Columns<T>, to: (name: string, i: number) => string): string =>
  columns
    .map(([name], i) => [name, i] as const)
    .filter(([name]) => name !== "id")
    .map(([name, i]) => `${name} = ${to(name, i)}`)
    .join(", ");

function toEntry(row: SqlRow): Entry {
  return parse(
    entrySchema,
    {
      id: row["id"],
      source: row["source"],
      key: row["key"],
      url: row["url"],
      title: row["title"],
      publishedAt: row["published_at"],
      tags: unjson(row["tags"]),
      facts: unjson(row["facts"]),
      origin: { name: row["origin_name"], icon: row["origin_icon"] },
      figure: row["figure"],
      pulse: unjsonOrNull(row["pulse"]),
      revision: row["revision"],
      readRevision: row["read_revision"],
      status: row["status"],
      outcome: row["outcome"],
      tier: row["tier"],
      readingId: row["reading_id"],
      listedAt: row["listed_at"],
      attempts: row["attempts"],
      wakeAt: row["wake_at"],
      firstSeenAt: row["first_seen_at"],
      updatedAt: row["updated_at"],
      version: row["version"],
      reread: unjsonOrNull(row["reread"]),
    },
    "stored entry",
  );
}

function toReading(row: SqlRow): Reading {
  return parse(
    readingSchema,
    {
      id: row["id"],
      entryId: row["entry_id"],
      revision: row["revision"],
      inputHash: row["input_hash"],
      promptHash: row["prompt_hash"],
      model: row["model"],
      document: unjsonOrNull(row["document"]),
      judgment: unjson(row["judgment"]),
      nothingReason: row["nothing_reason"],
      evidenceRef: row["evidence_ref"],
      usage: unjsonOrNull(row["usage"]),
      createdAt: row["created_at"],
    },
    "stored reading",
  );
}

function toVerdict(row: SqlRow): Verdict {
  return parse(
    verdictSchema,
    {
      entryId: row["entry_id"],
      seq: row["seq"],
      revision: row["revision"],
      readingId: row["reading_id"],
      rule: { id: row["rule_id"], version: row["rule_version"] },
      inputs: unjson(row["inputs"]),
      outcome: row["outcome"],
      tier: row["tier"],
      reasons: unjson(row["reasons"]),
      createdAt: row["created_at"],
    },
    "stored verdict",
  );
}

function toDelivery(row: SqlRow): Delivery {
  const dryRun = row["dry_run"];
  return parse(
    deliverySchema,
    {
      id: row["id"],
      entryId: row["entry_id"],
      output: row["output"],
      route: row["route"],
      tier: row["tier"],
      state: row["state"],
      skippedReason: row["skipped_reason"],
      attempts: row["attempts"],
      notBefore: row["not_before"],
      expiresAt: row["expires_at"],
      dryRun: dryRun === 1 ? true : dryRun === 0 ? false : dryRun,
      providerMessageId: row["provider_message_id"],
      lastErrorCode: row["last_error_code"],
      createdAt: row["created_at"],
      updatedAt: row["updated_at"],
      reread: unjsonOrNull(row["reread"]),
    },
    "stored delivery",
  );
}

function toSchedule(row: SqlRow): PollSchedule {
  return parse(
    pollScheduleSchema,
    {
      source: row["source"],
      nextPollAt: row["next_poll_at"],
      claimedUntil: row["claimed_until"],
      lastPolledAt: row["last_polled_at"],
      consecutiveFailures: row["consecutive_failures"],
    },
    "stored poll schedule",
  );
}

function toIncident(row: SqlRow): Incident {
  return parse(
    incidentSchema,
    {
      subject: row["subject"],
      stage: row["stage"],
      openedAt: row["opened_at"],
      lastFailedAt: row["last_failed_at"],
      failures: row["failures"],
      lastErrorCode: row["last_error_code"],
      lastMessage: row["last_message"],
      announcedAt: row["announced_at"],
    },
    "stored incident",
  );
}

function toIssue(row: SqlRow): Issue {
  return parse(
    issueSchema,
    {
      id: row["id"],
      digest: row["digest"],
      period: row["period"],
      windowStart: row["window_start"],
      windowEnd: row["window_end"],
      publishAt: row["publish_at"],
      staleAt: row["stale_at"],
      state: row["state"],
      attempts: row["attempts"],
      wakeAt: row["wake_at"],
      body: unjsonOrNull(row["body"]),
      skippedReason: row["skipped_reason"],
      itemCount: row["item_count"],
      model: row["model"],
      promptHash: row["prompt_hash"],
      inputHash: row["input_hash"],
      evidenceRef: row["evidence_ref"],
      usage: unjsonOrNull(row["usage"]),
      writtenAt: row["written_at"],
      lastErrorCode: row["last_error_code"],
      draftRef: row["draft_ref"],
      sendState: row["send_state"],
      sendAttempts: row["send_attempts"],
      providerMessageId: row["provider_message_id"],
      sendErrorCode: row["send_error_code"],
      createdAt: row["created_at"],
      updatedAt: row["updated_at"],
      version: row["version"],
    },
    "stored issue",
  );
}

const CURSOR = /^(\d+):([0-9a-f]{64})$/u;

function decodeCursor(cursor: string): readonly [listedAt: number, id: string] {
  const match = CURSOR.exec(cursor);
  const listedAt = Number(match?.[1]);
  if (match?.[2] === undefined || !Number.isSafeInteger(listedAt)) {
    throw new AppError("invalid_data", "Invalid timeline cursor");
  }
  return [listedAt, match[2]];
}

const INSERT_ENTRY = `INSERT INTO entries (${names(ENTRY)}) VALUES (${slots(ENTRY)})
  ON CONFLICT (id) DO NOTHING RETURNING id`;

const UPDATE_ENTRY = `UPDATE entries SET ${assignments(ENTRY, (_, i) => `?${i + 1}`)}
  WHERE id = ?1 AND version = ?${ENTRY.length + 1} RETURNING id`;

const INSERT_ISSUE = `INSERT INTO issues (${names(ISSUE)}) VALUES (${slots(ISSUE)})
  ON CONFLICT (id) DO NOTHING RETURNING id`;

const UPDATE_ISSUE = `UPDATE issues SET ${assignments(ISSUE, (_, i) => `?${i + 1}`)}
  WHERE id = ?1 AND version = ?${ISSUE.length + 1} RETURNING id`;

const SET_ENTRY_PULSE = "UPDATE entries SET pulse = ?2 WHERE id = ?1";

const CLAIM_ENTRY = `UPDATE entries
  SET status = 'reading', attempts = attempts + 1, wake_at = ?3, updated_at = ?2,
    version = version + 1
  WHERE id = ?1
    AND (status = 'queued' OR (status = 'reading' AND wake_at IS NOT NULL AND wake_at <= ?2))
  RETURNING *`;

const DUE_ENTRIES = `SELECT * FROM entries
  WHERE source = ?1 AND wake_at IS NOT NULL AND wake_at <= ?2
  ORDER BY wake_at, id LIMIT ?3`;

const APPEND_VERDICT = `INSERT INTO verdicts
  (entry_id, seq, revision, reading_id, rule_id, rule_version, inputs, outcome, tier, reasons,
    created_at)
  SELECT ?1, COALESCE(MAX(seq), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
  FROM verdicts WHERE entry_id = ?1
  RETURNING *`;

const INSERT_DELIVERY = `INSERT INTO deliveries (${names(DELIVERY)}) VALUES (${slots(DELIVERY)})
  ON CONFLICT (id) DO UPDATE SET ${assignments(DELIVERY, (name) => `excluded.${name}`)}
  WHERE deliveries.state = 'skipped' AND excluded.state = 'pending'
  RETURNING id`;

const column = <T>(columns: Columns<T>, name: string): number =>
  columns.findIndex(([named]) => named === name) + 1;

const REPLAN_DELIVERY = `UPDATE deliveries SET ${assignments(DELIVERY, (_, i) => `?${i + 1}`)}
  WHERE id = ?1 AND state IN ('sent', 'failed', 'unknown', 'expired')
    AND state = ?${DELIVERY.length + 1} AND attempts = ?${DELIVERY.length + 2}
    AND updated_at = ?${DELIVERY.length + 3}
  RETURNING id`;

const SETTLE_DELIVERY = `UPDATE deliveries SET ${assignments(DELIVERY, (_, i) => `?${i + 1}`)}
  WHERE id = ?1 AND state = 'sending' AND attempts = ?${column(DELIVERY, "attempts")}
  RETURNING id`;

// One statement: the busy and pace conditions are re-checked by the same write that claims.
const CLAIM_DELIVERY = `UPDATE deliveries
  SET state = 'sending', attempts = attempts + 1, updated_at = ?2
  WHERE id = (
      SELECT id FROM deliveries
      WHERE route = ?1 AND state = 'pending' AND (not_before IS NULL OR not_before <= ?2)
      ORDER BY tier DESC, created_at, id
      LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM deliveries WHERE route = ?1 AND state = 'sending')
    AND (?3 = 0 OR NOT EXISTS (
      SELECT 1 FROM deliveries
      WHERE route = ?1 AND state IN ('sent', 'unknown') AND updated_at > ?2 - ?3))
  RETURNING *`;

// Run in the same batch as the claim, so it explains a failed claim from the same snapshot.
const ROUTE_PROBE = `SELECT
  EXISTS (SELECT 1 FROM deliveries WHERE route = ?1 AND state = 'sending') AS busy,
  (SELECT MAX(updated_at) FROM deliveries
    WHERE route = ?1 AND state IN ('sent', 'unknown') AND updated_at > ?2 - ?3) AS last_sent`;

const STALE_SENDING = `SELECT * FROM deliveries
  WHERE route = ?1 AND state = 'sending' AND updated_at <= ?2
  ORDER BY updated_at, id LIMIT ?3`;

const CLAIM_POLL = `INSERT INTO schedule
  (source, next_poll_at, claimed_until, last_polled_at, consecutive_failures)
  VALUES (?1, ?2, ?3, NULL, 0)
  ON CONFLICT (source) DO UPDATE SET claimed_until = ?3
  WHERE schedule.next_poll_at <= ?2
    AND (schedule.claimed_until IS NULL OR schedule.claimed_until <= ?2)
  RETURNING *`;

const RECORD_POLL = `INSERT INTO schedule
  (source, next_poll_at, claimed_until, last_polled_at, consecutive_failures)
  VALUES (?1, ?3, NULL, ?2, ?4)
  ON CONFLICT (source) DO UPDATE SET
    next_poll_at = ?3, claimed_until = NULL, last_polled_at = ?2,
    consecutive_failures = CASE WHEN ?4 = 0 THEN 0 ELSE schedule.consecutive_failures + 1 END`;

// An incident opens with failures = 1 and every later failure adds 1, so the returned row was
// inserted, not updated, exactly when its failures is 1.
const RECORD_FAILURE = `INSERT INTO incidents
  (subject, stage, opened_at, last_failed_at, failures, last_error_code, last_message)
  VALUES (?1, ?2, ?3, ?3, 1, ?4, ?5)
  ON CONFLICT (subject, stage) DO UPDATE SET
    failures = incidents.failures + 1, last_failed_at = ?3, last_error_code = ?4,
    last_message = ?5
  RETURNING *`;

/**
 * `EngineStore` over SQLite as D1 runs it. D1 has no interactive transactions, so every method
 * is one statement or one batch; see the README for the argument per method.
 */
// The ids travel as one JSON array, since D1 binds at most 100 values to a statement.
const BY_IDS = (table: string, key: string): string =>
  `SELECT * FROM ${table} WHERE ${key} IN (SELECT value FROM json_each(?1))`;

export function d1EngineStore(db: SqlDriver): EngineStore {
  const one = async (sql: string, ...bound: SqlValue[]): Promise<SqlRow | null> =>
    db
      .prepare(sql)
      .bind(...bound)
      .first();
  const many = async (sql: string, ...bound: SqlValue[]): Promise<readonly SqlRow[]> =>
    db
      .prepare(sql)
      .bind(...bound)
      .all();

  return {
    async insertEntry(entry) {
      const row = parse(entrySchema, entry, "entry");
      return (await one(INSERT_ENTRY, ...values(ENTRY, row))) !== null;
    },

    async getEntry(id) {
      const row = await one("SELECT * FROM entries WHERE id = ?1", id);
      return row === null ? null : toEntry(row);
    },

    async getEntries(ids) {
      return ids.length === 0 ? [] : (await many(BY_IDS("entries", "id"), json(ids))).map(toEntry);
    },

    async updateEntry(next) {
      const row = parse(entrySchema, next, "entry");
      return (await one(UPDATE_ENTRY, ...values(ENTRY, row), row.version - 1)) !== null;
    },

    async setEntryPulse(id, pulse) {
      const value = parse(pulseSchema, pulse, "entry pulse");
      await db.prepare(SET_ENTRY_PULSE).bind(id, json(value)).run();
    },

    async claimEntryForReading(id, lease) {
      const row = await one(CLAIM_ENTRY, id, lease.now, lease.until);
      return row === null ? null : toEntry(row);
    },

    async listDueEntries(query) {
      return (await many(DUE_ENTRIES, query.source, query.now, query.limit)).map(toEntry);
    },

    async listTimeline(query) {
      const where = ["listed_at IS NOT NULL"];
      const bound: SqlValue[] = [query.limit + 1];
      if (query.source !== undefined) {
        bound.push(query.source);
        where.push(`source = ?${bound.length}`);
      }
      if (query.cursor !== undefined) {
        const [listedAt, id] = decodeCursor(query.cursor);
        bound.push(listedAt, id);
        const [at, after] = [`?${bound.length - 1}`, `?${bound.length}`];
        where.push(`(listed_at < ${at} OR (listed_at = ${at} AND id < ${after}))`);
      }
      const rows = await many(
        `SELECT * FROM entries WHERE ${where.join(" AND ")}
          ORDER BY listed_at DESC, id DESC LIMIT ?1`,
        ...bound,
      );
      const entries = rows.slice(0, query.limit).map(toEntry);
      const last = entries.at(-1);
      const more = rows.length > query.limit && last !== undefined;
      return { entries, cursor: more ? `${last.listedAt ?? 0}:${last.id}` : null };
    },

    async putReading(reading) {
      const row = parse(readingSchema, reading, "reading");
      const inserted = await one(
        `INSERT INTO readings (${names(READING)}) VALUES (${slots(READING)})
          ON CONFLICT (id) DO NOTHING RETURNING id`,
        ...values(READING, row),
      );
      return inserted !== null;
    },

    async getReading(id) {
      const row = await one("SELECT * FROM readings WHERE id = ?1", id);
      return row === null ? null : toReading(row);
    },

    async getReadings(ids) {
      return ids.length === 0
        ? []
        : (await many(BY_IDS("readings", "id"), json(ids))).map(toReading);
    },

    async appendVerdict(verdict) {
      // The seq is checked as a placeholder; the statement assigns the real one.
      const draft = parse(verdictSchema, { ...verdict, seq: 1 }, "verdict");
      const row = await one(
        APPEND_VERDICT,
        draft.entryId,
        draft.revision,
        draft.readingId,
        draft.rule.id,
        draft.rule.version,
        json(draft.inputs),
        draft.outcome,
        draft.tier,
        json(draft.reasons),
        draft.createdAt,
      );
      if (row === null) throw new AppError("internal", "Appending a verdict returned no row");
      return toVerdict(row);
    },

    async listVerdicts(entryId) {
      return (await many("SELECT * FROM verdicts WHERE entry_id = ?1 ORDER BY seq", entryId)).map(
        toVerdict,
      );
    },

    async insertDelivery(delivery) {
      const row = parse(deliverySchema, delivery, "delivery");
      return (await one(INSERT_DELIVERY, ...values(DELIVERY, row))) !== null;
    },

    async replanDelivery(previous, next) {
      const row = parse(deliverySchema, next, "delivery");
      if (row.state !== "pending" || row.id !== previous.id) {
        throw new AppError("internal", "A delivery is planned again as pending, under its own id");
      }
      const replaced = await one(
        REPLAN_DELIVERY,
        ...values(DELIVERY, row),
        previous.state,
        previous.attempts,
        previous.updatedAt,
      );
      return replaced !== null;
    },

    async getDelivery(id) {
      const row = await one("SELECT * FROM deliveries WHERE id = ?1", id);
      return row === null ? null : toDelivery(row);
    },

    async listDeliveriesOf(entryIds) {
      return entryIds.length === 0
        ? []
        : (await many(BY_IDS("deliveries", "entry_id"), json(entryIds))).map(toDelivery);
    },

    async listDeliveries(entryId) {
      return (
        await many("SELECT * FROM deliveries WHERE entry_id = ?1 ORDER BY created_at, id", entryId)
      ).map(toDelivery);
    },

    async claimNextDelivery(route, at): Promise<DeliveryClaim> {
      const [claimed, probe] = await db.batch([
        db.prepare(CLAIM_DELIVERY).bind(route, at.now, at.paceMs),
        db.prepare(ROUTE_PROBE).bind(route, at.now, at.paceMs),
      ]);
      const row = claimed?.[0];
      if (row !== undefined) return { kind: "claimed", delivery: toDelivery(row) };
      if (probe?.[0]?.["busy"] === 1) return { kind: "busy" };
      const lastSent = probe?.[0]?.["last_sent"];
      if (at.paceMs > 0 && typeof lastSent === "number") {
        return { kind: "paced", until: lastSent + at.paceMs };
      }
      return { kind: "idle" };
    },

    async settleDelivery(next) {
      const row = parse(deliverySchema, next, "delivery");
      if (row.state === "sending") {
        throw new AppError("internal", "A delivery cannot be settled as sending");
      }
      return (await one(SETTLE_DELIVERY, ...values(DELIVERY, row))) !== null;
    },

    async listStaleSending(query) {
      return (await many(STALE_SENDING, query.route, query.before, query.limit)).map(toDelivery);
    },

    async claimPoll(source, lease) {
      const row = await one(CLAIM_POLL, source, lease.now, lease.until);
      return row === null ? null : toSchedule(row);
    },

    async recordPoll(source, result) {
      await db
        .prepare(RECORD_POLL)
        .bind(source, result.at, result.nextPollAt, result.ok ? 0 : 1)
        .run();
    },

    async getSchedule(source) {
      const row = await one("SELECT * FROM schedule WHERE source = ?1", source);
      return row === null ? null : toSchedule(row);
    },

    async recordFailure(key, failure) {
      const row = await one(
        RECORD_FAILURE,
        key.subject,
        key.stage,
        failure.at,
        failure.code,
        failure.message,
      );
      if (row === null) throw new AppError("internal", "Recording a failure returned no row");
      const incident = toIncident(row);
      return { incident, opened: incident.failures === 1 };
    },

    async recordSuccess(key) {
      const row = await one(
        "DELETE FROM incidents WHERE subject = ?1 AND stage = ?2 RETURNING *",
        key.subject,
        key.stage,
      );
      return row === null ? null : toIncident(row);
    },

    async markIncidentAnnounced(key, mark) {
      const row = await one(
        `UPDATE incidents SET announced_at = ?4
          WHERE subject = ?1 AND stage = ?2 AND opened_at = ?3 AND announced_at IS NULL
          RETURNING subject`,
        key.subject,
        key.stage,
        mark.openedAt,
        mark.at,
      );
      return row !== null;
    },

    async listOpenIncidents() {
      return (await many("SELECT * FROM incidents ORDER BY opened_at, subject, stage")).map(
        toIncident,
      );
    },

    async insertIssue(issue) {
      const row = parse(issueSchema, issue, "issue");
      return (await one(INSERT_ISSUE, ...values(ISSUE, row))) !== null;
    },

    async getIssue(id) {
      const row = await one("SELECT * FROM issues WHERE id = ?1", id);
      return row === null ? null : toIssue(row);
    },

    async updateIssue(next) {
      const row = parse(issueSchema, next, "issue");
      return (await one(UPDATE_ISSUE, ...values(ISSUE, row), row.version - 1)) !== null;
    },

    async listDueIssues(query) {
      const rows = await many(
        `SELECT * FROM issues WHERE wake_at IS NOT NULL AND wake_at <= ?1
          ORDER BY wake_at, id LIMIT ?2`,
        query.now,
        query.limit,
      );
      return rows.map(toIssue);
    },

    async listIssues(query) {
      const bound: SqlValue[] = [query.digest, query.now, query.limit];
      const before = query.before === undefined ? "" : "AND period < ?4";
      if (query.before !== undefined) bound.push(query.before);
      const rows = await many(
        `SELECT * FROM issues
          WHERE digest = ?1 AND state = 'written' AND publish_at <= ?2 ${before}
          ORDER BY period DESC LIMIT ?3`,
        ...bound,
      );
      return rows.map(toIssue);
    },
  };
}
