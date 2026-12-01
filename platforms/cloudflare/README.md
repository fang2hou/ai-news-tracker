# @tracker/platform-cloudflare

The Cloudflare implementation of the engine's platform ports. The stores run on D1, which is SQLite. The Worker entry points and the first deployment come later.

## Stores

`d1EngineStore(db)` and `d1SourceState(db, clock)` take a `SqlDriver`. The driver has six operations: `prepare`, `bind`, `first`, `all`, `run` and `batch`. There are two drivers:

| Driver | Where |
| --- | --- |
| `d1Driver(env.DB)` | In a Worker. Give it the plain D1 binding, never a `withSession` view. A read replica can lag the primary, and every claim below depends on reading the latest write. |
| `nodeSqliteDriver()` (`src/node-sqlite.ts`, not exported) | In tests, over Node's built-in `node:sqlite` with an in-memory database. It works under the test runner's permission sandbox on Node 26.13.1, which bundles SQLite 3.54.1. |

The tests run every contract suite twice. The first run uses `nodeSqliteDriver`. The second uses `d1Driver` over a fake binding that has D1's result shapes and is backed by `node:sqlite`.

Each value is bound as a string, a number or null. Booleans are stored as 0 and 1 and decoded by the store. JSON values are stored as text. Every row read back goes through the engine's zod schema. Time comes only from the arguments and from the injected `Clock`. No statement calls SQLite's own date or time functions.

### Migrations

`migrate(db, clock)` applies `MIGRATIONS` in order and records each one in `tracker_migrations (id, applied_at)`. The name `d1_migrations` is avoided because wrangler uses it. It is safe to run on every deploy, and safe to run concurrently:

- Each migration commits in one batch. The batch inserts its ledger row first and then runs the migration's statements.
- A second runner's batch fails on the ledger's primary key and rolls back whole. The runner then sees the migration recorded and moves on. This also holds for a migration that is not idempotent, such as `ALTER TABLE … ADD COLUMN`.
- A failing migration leaves neither its ledger row nor any partial schema behind.
- `migrate` refuses to run on a database that has a migration this code does not know (`invalid_config`). Such a database is ahead of the code.

A migration is never edited once it is deployed. Any change is a new migration.

### Schema

Every table is `STRICT`, as the D1 type-conversion docs recommend. Keys use the default `BINARY` collation, so `source_state` keys sort by UTF-8 bytes, which is code point order.

| Table | Primary key | Other columns |
| --- | --- | --- |
| `entries` | `id` | One column per `Entry` field. `tags` and `facts` are JSON. |
| `readings` | `id` | One column per field. `document`, `judgment` and `usage` are JSON, so optional document fields round-trip absent rather than null. |
| `verdicts` | `(entry_id, seq)` | `rule_id`, `rule_version`. `inputs` and `reasons` are JSON. |
| `deliveries` | `id` | One column per field. `dry_run` is 0 or 1. |
| `schedule` | `source` | `next_poll_at`, `claimed_until`, `last_polled_at`, `consecutive_failures`. |
| `incidents` | `(source, stage)` | One row per open incident. |
| `source_state` | `(source, partition, key)` | `value` (JSON), `version`, `expires_at`. |
| `tracker_migrations` | `id` | `applied_at`. |

| Index | Serves |
| --- | --- |
| `entries_due (source, wake_at, id) WHERE wake_at IS NOT NULL` | `listDueEntries` |
| `entries_timeline (listed_at, id) WHERE listed_at IS NOT NULL` | `listTimeline`, all sources (scanned backwards) |
| `entries_source_timeline (source, listed_at, id) WHERE listed_at IS NOT NULL` | `listTimeline` for one source |
| `deliveries_entry (entry_id, created_at, id)` | `listDeliveries` |
| `deliveries_route_state (route, state, updated_at, id)` | Three uses in `claimNextDelivery` (the busy check, the pace check and the probe), plus `listStaleSending` |
| `deliveries_route_pending (route, tier DESC, created_at, id) WHERE state = 'pending'` | The next pending row in `claimNextDelivery` |
| Primary keys | Every key lookup and insert. Also `listVerdicts` (`entry_id` prefix) and `source_state` get and list (`(source, partition)` prefix, then key range). |

`listOpenIncidents` scans `incidents`. That table holds at most three rows per source.

Expired `source_state` rows are filtered out by every statement and stay in the table until a put replaces them. Nothing purges them yet.

## Atomicity

D1 has no interactive transactions. Every method below is either one statement or one `batch`, and a batch is one transaction. The argument rests on that, and on D1 executing each statement and each batch against one primary database instance. It does not rest on the race tests. Under `node:sqlite` the race tests show that one statement per method is enough. They do not exercise D1's own concurrency.

| Method | How it is atomic |
| --- | --- |
| `insertEntry`, `putReading` | `INSERT … ON CONFLICT (id) DO NOTHING RETURNING id`. A returned row means this call wrote. |
| `updateEntry` | `UPDATE … WHERE id = ? AND version = next.version - 1 RETURNING id` |
| `claimEntryForReading` | `UPDATE … SET status = 'reading', attempts + 1, wake_at, updated_at, version + 1 WHERE id = ? AND (status = 'queued' OR (status = 'reading' AND wake_at IS NOT NULL AND wake_at <= now)) RETURNING *` |
| `appendVerdict` | `INSERT INTO verdicts SELECT …, COALESCE(MAX(seq), 0) + 1 … FROM verdicts WHERE entry_id = ? RETURNING *`. The read of `MAX(seq)` and the insert are one statement. A duplicate would fail on the primary key, not be written. |
| `insertDelivery` | `INSERT … ON CONFLICT (id) DO UPDATE SET … WHERE deliveries.state = 'skipped' AND excluded.state = 'pending' RETURNING id`. A returned row means it inserted or revived. |
| `settleDelivery` | `UPDATE … WHERE id = ? AND state = 'sending' AND attempts = ? RETURNING id` |
| `claimNextDelivery` | See below. |
| `claimPoll` | `INSERT … ON CONFLICT (source) DO UPDATE SET claimed_until = until WHERE next_poll_at <= now AND (claimed_until IS NULL OR claimed_until <= now) RETURNING *` |
| `recordPoll` | One upsert. `consecutive_failures` is reset or incremented in place. |
| `recordFailure` | One upsert with `RETURNING *`. A new incident is inserted with `failures = 1`, and every later failure adds 1. So `opened` is `failures === 1` in the returned row. That row is either the inserted row or the updated row, never both. |
| `recordSuccess` | `DELETE … RETURNING *`. Only the call that deleted the row gets it back. |
| `markIncidentAnnounced` | `UPDATE … SET announced_at WHERE source = ? AND stage = ? AND opened_at = ? AND announced_at IS NULL RETURNING source`. A returned row means this call marked it. `recordFailure`'s upsert never writes `announced_at`, so a repeat failure keeps the mark. |
| `SourceState.put` | Three statements, chosen by `ifVersion`. Without it: an upsert whose `version` becomes 1 when the stored row has expired and `version + 1` otherwise, incremented in place. With `ifVersion: 0`: an insert whose `ON CONFLICT DO UPDATE` applies only when the stored row has expired. With `ifVersion > 0`: `UPDATE … WHERE version = ? AND` the row is live. It never inserts. All three use `RETURNING version`. |

### `claimNextDelivery`

It is one batch of two statements:

1. The claim is one guarded `UPDATE`. Its condition holds three checks:
   - It targets the first due pending row: `id = (SELECT id … WHERE route = ? AND state = 'pending' AND (not_before IS NULL OR not_before <= now) ORDER BY tier DESC, created_at, id LIMIT 1)`.
   - It re-checks that the route is free: `NOT EXISTS (… state = 'sending')`.
   - It re-checks pacing: `(paceMs = 0 OR NOT EXISTS (… state IN ('sent', 'unknown') AND updated_at > now - paceMs))`.

   The write that claims is the write that checks, so two concurrent calls cannot both claim. The first call's `sending` row makes the second call's `NOT EXISTS` false.
2. A probe `SELECT` reads whether a `sending` row exists and the newest `sent` or `unknown` `updated_at` in the pace window.

When the claim returned a row, the result is `claimed`. Otherwise the probe explains why, read from the same transaction: `busy`, then `paced` (only when `paceMs > 0`, `until` = newest + `paceMs`), then `idle`.

## Documentation relied on

- D1 `batch()`: "D1 runs the statements in order in one SQLite transaction and commits them together. If a statement fails or D1 cannot commit the transaction, none of the changes in the batch take effect." (<https://developers.cloudflare.com/d1/worker-api/d1-database/#batch>)
- No interactive transactions: D1 "rejects SQL transaction control statements such as `BEGIN`, `COMMIT`, … when you execute them through a Worker binding", and "To commit multiple statements together, pass prepared statements to `env.DB.batch([...])`." (<https://developers.cloudflare.com/d1/sql-api/sql-statements/#transactions>)
- `RETURNING` and guarded updates: "check the condition and write in the same `UPDATE ... WHERE ... RETURNING ...` statement. D1 applies the check and the write together. If the `UPDATE` matches no rows, `first()` returns `null`." (<https://developers.cloudflare.com/d1/best-practices/query-d1/#conditional-atomic-updates>)
- `first()` returns `null` "If the query returns no rows" (<https://developers.cloudflare.com/d1/worker-api/prepared-statements/#first>). `batch()` returns one `D1Result` per statement, and its `results` is "`[]` if empty, or null if it does not apply" (<https://developers.cloudflare.com/d1/worker-api/return-object/>).
- `?NNN` ordered parameters are supported (<https://developers.cloudflare.com/d1/worker-api/prepared-statements/>).
- Type conversion: numbers are stored as `REAL` or `INTEGER` and read back as numbers. Booleans become `0` and `1`. `undefined` is not supported. STRICT tables are recommended. (<https://developers.cloudflare.com/d1/worker-api/#type-conversion>)
- Single writer: "When using D1 without read replication, D1 routes all queries (both read and write) to a specific database instance … known as the primary database instance", and with replication, "All write queries are still forwarded to the primary database instance." (<https://developers.cloudflare.com/d1/best-practices/read-replication/>)
- Limits (<https://developers.cloudflare.com/d1/platform/limits/>):
  - 100 bound parameters per query. The widest statement here binds 21.
  - 100 KB per SQL statement.
  - 2 MB per string, `BLOB` or row. A reading's document and an entry's facts must stay below this.
  - 100 columns per table.
  - 5 terms in a compound `SELECT`. None is used.
  - 1000 queries per Worker invocation on the paid plan, 50 on the free plan.
  - 30 seconds per query.

## Where D1 and `node:sqlite` may differ

The tests cannot settle these. Check them on the first deployment:

- **SQLite version and features.** The schema needs `STRICT` (SQLite 3.37). The statements need `RETURNING` (3.35), upsert with `DO UPDATE … WHERE`, `DELETE … RETURNING`, `RETURNING` on an upsert, and partial indexes. D1's docs recommend STRICT tables and show `UPDATE … RETURNING`. They do not state the SQLite version.
- **Batch results.** The `claimNextDelivery` batch relies on the `results` of an `UPDATE … RETURNING` inside `batch()` holding the returned rows.
- **Strings with NUL.** `node:sqlite` stores, compares and returns a key that contains `\u0000` intact, and a test pins this. Whether D1's binding keeps such a string intact is not documented.
- **Number binding.** `node:sqlite` binds every JS number as a double. STRICT `INTEGER` columns store integral values as integers either way. D1 documents both conversions.
- **Query count.** Whether a two-statement batch counts as one query or two toward the per-invocation limit is not documented.
- **Plan quality.** That D1's planner picks the partial indexes listed above is assumed, not observed. Check with `EXPLAIN QUERY PLAN` on D1.
