export interface Migration {
  // Ordered, and never renamed or edited once deployed: a change is a new migration.
  readonly id: string;
  readonly statements: readonly string[];
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: "0001_engine_store",
    statements: [
      `CREATE TABLE entries (
        id TEXT NOT NULL PRIMARY KEY,
        source TEXT NOT NULL,
        key TEXT NOT NULL,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        published_at INTEGER,
        tags TEXT NOT NULL,
        facts TEXT NOT NULL,
        revision INTEGER NOT NULL,
        read_revision INTEGER NOT NULL,
        status TEXT NOT NULL,
        outcome TEXT,
        tier INTEGER,
        reading_id TEXT,
        listed_at INTEGER,
        attempts INTEGER NOT NULL,
        wake_at INTEGER,
        first_seen_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        version INTEGER NOT NULL
      ) STRICT`,
      "CREATE INDEX entries_due ON entries (source, wake_at, id) WHERE wake_at IS NOT NULL",
      "CREATE INDEX entries_timeline ON entries (listed_at, id) WHERE listed_at IS NOT NULL",
      `CREATE INDEX entries_source_timeline ON entries (source, listed_at, id)
        WHERE listed_at IS NOT NULL`,
      `CREATE TABLE readings (
        id TEXT NOT NULL PRIMARY KEY,
        entry_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        input_hash TEXT NOT NULL,
        prompt_hash TEXT NOT NULL,
        model TEXT NOT NULL,
        document TEXT,
        judgment TEXT NOT NULL,
        nothing_reason TEXT,
        evidence_ref TEXT,
        usage TEXT,
        created_at INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE verdicts (
        entry_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        reading_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        rule_version TEXT NOT NULL,
        inputs TEXT NOT NULL,
        outcome TEXT NOT NULL,
        tier INTEGER,
        reasons TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (entry_id, seq)
      ) STRICT`,
      `CREATE TABLE deliveries (
        id TEXT NOT NULL PRIMARY KEY,
        entry_id TEXT NOT NULL,
        output TEXT NOT NULL,
        route TEXT NOT NULL,
        tier INTEGER NOT NULL,
        state TEXT NOT NULL,
        skipped_reason TEXT,
        attempts INTEGER NOT NULL,
        not_before INTEGER,
        expires_at INTEGER NOT NULL,
        dry_run INTEGER NOT NULL,
        provider_message_id TEXT,
        last_error_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT`,
      "CREATE INDEX deliveries_entry ON deliveries (entry_id, created_at, id)",
      "CREATE INDEX deliveries_route_state ON deliveries (route, state, updated_at, id)",
      `CREATE INDEX deliveries_route_pending ON deliveries (route, tier DESC, created_at, id)
        WHERE state = 'pending'`,
      `CREATE TABLE schedule (
        source TEXT NOT NULL PRIMARY KEY,
        next_poll_at INTEGER NOT NULL,
        claimed_until INTEGER,
        last_polled_at INTEGER,
        consecutive_failures INTEGER NOT NULL
      ) STRICT`,
      `CREATE TABLE incidents (
        source TEXT NOT NULL,
        stage TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        last_failed_at INTEGER NOT NULL,
        failures INTEGER NOT NULL,
        last_error_code TEXT NOT NULL,
        last_message TEXT NOT NULL,
        PRIMARY KEY (source, stage)
      ) STRICT`,
      `CREATE TABLE source_state (
        source TEXT NOT NULL,
        partition TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        version INTEGER NOT NULL,
        expires_at INTEGER,
        PRIMARY KEY (source, partition, key)
      ) STRICT`,
    ],
  },
  {
    id: "0002_incident_announcements",
    statements: ["ALTER TABLE incidents ADD COLUMN announced_at INTEGER"],
  },
  {
    id: "0003_incident_subjects",
    statements: [
      // Delivery incidents were keyed by source and are now keyed by output: one left open under
      // a source id would never clear.
      "DELETE FROM incidents WHERE stage = 'deliver'",
      "ALTER TABLE incidents RENAME COLUMN source TO subject",
    ],
  },
  {
    id: "0004_entry_presentation",
    statements: [
      "ALTER TABLE entries ADD COLUMN origin_name TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE entries ADD COLUMN origin_icon TEXT",
      "ALTER TABLE entries ADD COLUMN figure TEXT",
      "ALTER TABLE entries ADD COLUMN pulse TEXT",
      // Rows stored before origins existed are named after their first tag (a changelog entry's
      // product or repository), else their source, and get the generic icon.
      "UPDATE entries SET origin_name = COALESCE(json_extract(tags, '$[0]'), source)",
    ],
  },
];
