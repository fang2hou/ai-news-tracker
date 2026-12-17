# @tracker/platform-cloudflare

The Cloudflare implementation of the engine's platform ports and the Worker entry points. The stores run on D1, which is SQLite.

## Platform

`cloudflarePlatform(env, options)` assembles a `Platform` from a Worker's bindings:

| Binding | Type | Port |
| --- | --- | --- |
| `DB` | D1 database | `store` and `state(source)`, through `d1Driver` |
| `BLOBS` | R2 bucket | `blobs` |
| `POLL_QUEUE`, `READ_QUEUE`, `DELIVER_QUEUE` | Queues producers | `queue`, one queue per stage; `digest` jobs go to the read queue |
| `AI` (optional) | Workers AI | `pdfText`, plain-text PDF conversion with metadata and embedded image conversion disabled |
| `PAUSE_AI`, `PAUSE_NOTIFICATIONS` | Variables | `paused`. Unset, `false`, `"false"`, `"0"` or `""` means running. `true`, `"true"` or `"1"` means paused. Anything else is `invalid_config`. |
| Any other text binding | Secret | `secrets.get(name)` |

The options are:

- `clock`: defaults to the system clock.
- `transport`: the Worker's `fetch`, used for egress and for DNS.
- `resolve`: a resolver. It defaults to DNS over HTTPS.
- `egress`: overrides for `timeoutMs`, `maxBytes` and `maxRedirects`.

The platform does not migrate the database. The entry points run `migrate` first (below). Every binding type is declared structurally in this package, so nothing depends on the Workers type definitions.

## Entry points

```ts
export default cloudflare(deployment, { site: createSite }); // { fetch, scheduled, queue }
```

A platform may not import `@tracker/site`, so the deployment passes the site's factory, typed as the engine's `SiteFactory`. The handler builds the factory's argument with the engine's `siteParts(deployment, platform, engine, logger)`, so `createSite` itself is the factory and the composition file needs no wrapper. The other options are the engine's timing overrides, the platform options, the log level, and a `write` for tests.

| Handler | Does |
| --- | --- |
| `scheduled` | `engine.tick()`. The cron should fire every minute. |
| `queue` | Maps the batch's queue name to a queue stage with `queueStage`, decodes the batch with `decodeJobs`, and calls `engine.handle` on each job in turn. A job that settled is acknowledged. A job whose handling rejected (the store or the queue could not be reached) is retried. A body that is not a job of that queue is logged (`worker.queue.dropped`) and acknowledged, because it can never succeed. |
| `fetch` | Builds the site from the isolate's store and the deployment, and serves the request. |

**Queue names.** One `queue` handler receives every consumer batch, so the queue stage comes from the queue's name: exactly one of its hyphen-separated parts must be `poll`, `read` or `deliver`, as in `tracker-poll-dev`. `digest` jobs travel on the read queue (`queueOf`), so a digest needs no queue, binding or consumer of its own; both are long model calls under the same 15-minute consumer limit. Any other name fails the batch with `invalid_config` and acknowledges nothing, so the misconfiguration shows in the logs instead of jobs disappearing.

**Once per isolate.** The platform and the engine are built from `env` on the first invocation and kept in a `WeakMap` keyed by `env`, which the runtime keeps for the isolate. They hold bindings and no pending promise, so later invocations can share them. The site handler is built per request instead: `createSite` starts hashing the stylesheet when it is built, and a promise begun in one invocation must not be awaited by another, because Workers may never run its continuations once that invocation has ended. A deployment or a switch that is invalid fails the build, which logs `worker.build_failed` at error level and fails the invocation. Nothing is cached, so the next invocation tries again.

**Migrations.** The idempotent migrations run before the first store use in each isolate, from whichever handler comes first, and run again on each invocation until one run succeeds. A new deploy starts new isolates, so the first invocation after a deploy migrates before it touches a table. The other places were rejected:

- Only in `scheduled`: a queue message or a page request can reach a new isolate before the next cron, and would find tables missing.
- In a separate deploy step (`wrangler d1 migrations apply`): wrangler would own a second ledger beside `tracker_migrations`, and a deploy without the step would break silently.

A successful run logs `worker.ready` with the ids it applied (empty when the database was current) and is remembered as a flag, not as a shared promise, for the reason above. Two invocations racing in a new isolate both run `migrate`, which is safe to run concurrently, and after a success each further run costs nothing. A failure logs `worker.migrate_failed` at error level with its code and fails the invocation: `scheduled` rejects (the cron run shows as failed), `queue` throws before acknowledging anything (the whole batch is retried), and `fetch` answers 503 with `retry-after: 60` and no body.

**Logs.** The engine, the sources, the outputs and the site log through the kernel's `consoleLogger`: one JSON object per line on the Worker's console, which `wrangler tail` and Workers Logs show as the message. The redactor is seeded with the value of every text binding in `env`. Those are the secrets and the switches, and the switches are shorter than the redactor's minimum, so every secret value is removed from every line wherever it appears, as well as every field whose key looks sensitive.

## Other ports

- **PDF text.** The adapter passes a PDF Blob to `AI.toMarkdown`, accepts plain text up to 1,000,000 characters and returns null for empty, invalid or unsuccessful responses. A timeout stops the read from waiting for the conversion.

- **Blobs.** `r2Blobs(bucket)` keys each object by the SHA-256 hex digest of its bytes.
  - A put first checks `head`, and writes only when the object is missing. The write passes `sha256` so that R2 verifies the bytes on receipt.
  - Two concurrent puts of the same bytes both write the same object, which is harmless.
  - A get for a key that is not a digest returns `null` without asking R2.
- **Queue.** `cloudflareQueue(queues)` validates the job and sends it as its own JSON body to the queue for its kind, `queueOf(kind)`: `digest` jobs to the read queue.
  - The delay is rounded up to whole seconds, so a job never wakes early.
  - It is then clamped to 0 to 86,400 seconds, the Queues limit. Zero is passed explicitly, so a queue-level default delay never applies.
  - A capped job only wakes sooner, and the store stays the source of truth.
- **Queue decoder.** `decodeJobs(batch, stage)` parses each message body with the engine's `jobSchema`. It returns the valid jobs that belong on that queue, each with its message. The other messages come back with an `invalid_data` error: a body that is not a job, and a job of another queue. Retrying them can never succeed, so the entry point should acknowledge them.
- **Secrets.** `bindingSecrets(env)` reads own properties of `env` by name. Only a non-empty string counts as a value. An unset name, an empty string, and a non-text binding such as `DB` all reject with `secret_missing`.

## Guarded fetch

`fetch` is `guardedFetch` from `@tracker/engine/egress`, over the Worker's `fetch` and `dohResolver`. The guard is shared by every platform; this platform supplies only the transport and the resolver. The defaults are a 30 s timeout, a 10 MiB body cap and 5 redirects. A request's own `timeoutMs` and `maxBytes` override them.

- **Address check before any request.** A Worker cannot connect to an address it chooses, so each hop is handled in three steps:
  1. The hop's URL must be http or https.
  2. A literal IP host is checked directly. The URL parser has already normalized forms such as `0x7f.1`, `2130706433` and `[::ffff:127.0.0.1]`. `localhost` and `*.localhost` are refused outright. Any other host is resolved, and every address it returns must be public.
  3. Only then does the request go out, by hostname.

  `isPublicAddress` (also from `@tracker/engine/egress`) accepts public IPv4 and global unicast IPv6 (`2000::/3`). Within those it refuses the same special-purpose ranges as the predecessor. That means loopback, private, shared, link-local, multicast, documentation and benchmarking ranges, IPv4-mapped and NAT64 IPv6, 6to4, and Teredo are all refused.
- **Resolver.** `dohResolver(transport)` queries `https://cloudflare-dns.com/dns-query` with `accept: application/dns-json`, for A and AAAA in parallel.
  - Answers count only under status NOERROR, and only records of the asked type (1 or 28), so CNAME records are skipped.
  - NXDOMAIN means no records of that family.
  - Any other status, an HTTP error or an unreadable answer is `upstream_unavailable`. So is a host with no address at all.
  - The DNS request itself bypasses the guard, because its endpoint is fixed.
- **Redirects.** Redirects are followed by hand: the transport is always called with `redirect: "manual"`, and each `Location` becomes a new hop that goes through the same check.
  - `redirect: "error"` refuses any redirect with `upstream_rejected`.
  - Past the hop limit, the request fails with `upstream_rejected`. An unparseable `Location` does too.
  - A 303, or a 301 or 302 answering a POST, continues as a body-less GET.
  - A hop to another origin drops `authorization`, `cookie` and `proxy-authorization`, and they stay dropped.
- **Timeout and size cap.** One `AbortSignal.timeout` covers DNS, every hop and the body. Every await is raced against it, so a transport that ignores the signal still times out (`timeout`). A declared `content-length` over the cap fails at once. Otherwise the body is re-streamed through a byte counter that fails it with `response_too_large` as soon as the cap is passed. The `AppError` reaches the caller from `text()`, `json()`, `arrayBuffer()` or a reader. Any other transport failure is `upstream_unavailable`.
- **Limits that remain.**
  - Between the DNS check and the connection the name could resolve differently (DNS rebinding). A Worker cannot pin the address it checked. This guard relies on the check plus Cloudflare's own refusal to route a Worker's subrequest to a private network.
  - Each hop costs two DoH subrequests plus the request itself. Workers allow 50 subrequests per invocation on the free plan and 10,000 on the paid plan, and every hop of a redirect chain counts.
  - The returned `Response` is rebuilt around the counted stream, so its `url` is empty.

## Stores

`d1EngineStore(db)` and `d1SourceState(db, clock)` take a `SqlDriver`. The driver has six operations: `prepare`, `bind`, `first`, `all`, `run` and `batch`. There are two drivers:

| Driver | Where |
| --- | --- |
| `d1Driver(env.DB)` | In a Worker. Give it the plain D1 binding, never a `withSession` view. A read replica can lag the primary, and every claim below depends on reading the latest write. |
| `nodeSqliteDriver()` (`@tracker/platform-cloudflare/node-sqlite`, never imported by a Worker) | In tests and local tools, over Node's built-in `node:sqlite` with an in-memory database. It works under the test runner's permission sandbox on Node 26.13.1, which bundles SQLite 3.54.1. |

The tests run every contract suite twice. The first run uses `nodeSqliteDriver`. The second uses `d1Driver` over a fake binding that has D1's result shapes and is backed by `node:sqlite`.

Each value is bound as a string, a number or null. Booleans are stored as 0 and 1 and decoded by the store. JSON values are stored as text. Every row read back goes through the engine's zod schema. Time comes only from the arguments and from the injected `Clock`. No statement calls SQLite's own date or time functions.

### Migrations

`migrate(db, clock)` applies `MIGRATIONS` in order and records each one in `tracker_migrations (id, applied_at)`. The name `d1_migrations` is avoided because wrangler uses it. It is safe to run on every deploy, and safe to run concurrently:

- Each migration commits in one batch. The batch inserts its ledger row first and then runs the migration's statements.
- A second runner's batch fails on the ledger's primary key and rolls back whole. The runner then sees the migration recorded and moves on. This also holds for a migration that is not idempotent, such as `ALTER TABLE … ADD COLUMN`.
- A failing migration leaves neither its ledger row nor any partial schema behind.
- `migrate` refuses to run on a database that has a migration this code does not know (`invalid_config`). Such a database is ahead of the code.

A migration is never edited once it is deployed. Any change is a new migration.

The one exception was a reset: on 2026-12-02 the four migrations deployed until then (`0001` to `0004`) were folded into `0001_engine_store`, because the production database was recreated empty. A database that still records `0002_incident_announcements`, `0003_incident_subjects` or `0004_entry_presentation` is refused as ahead of the code.

`0005_reread` adds a nullable `reread` column to `entries` and to `deliveries`, after `0002_digest_issues`, numbered past the folded ids so it is never mistaken for one of them. Rows written before it read back with no request. Once it is applied, code older than it refuses the database, so a rollback past it needs a new deploy of code that knows it.

`0006_issue_drafts` adds a nullable `draft_ref` column to `issues`, after `0005_reread`. Migrations apply in the order of `MIGRATIONS`, and their numbers rise in that order, which a test checks. Rows written before it read back with no draft. A rollback past it needs a new deploy of code that knows it, as for `0005_reread`.

### Schema

Every table is `STRICT`, as the D1 type-conversion docs recommend. Keys use the default `BINARY` collation, so `source_state` keys sort by UTF-8 bytes, which is code point order.

| Table | Primary key | Other columns |
| --- | --- | --- |
| `entries` | `id` | One column per `Entry` field, with `origin` as `origin_name` and `origin_icon`. `tags`, `facts`, `pulse` and `reread` are JSON. `setEntryPulse` is one `UPDATE` of `pulse` alone, so it never moves `version`. |
| `readings` | `id` | One column per field. `document`, `judgment` and `usage` are JSON, so optional document fields round-trip absent rather than null. |
| `verdicts` | `(entry_id, seq)` | `rule_id`, `rule_version`. `inputs` and `reasons` are JSON. |
| `deliveries` | `id` | One column per field. `dry_run` is 0 or 1; `reread` is JSON. |
| `schedule` | `source` | `next_poll_at`, `claimed_until`, `last_polled_at`, `consecutive_failures`. |
| `incidents` | `(subject, stage)` | One row per open incident. The subject is a source id for `poll` and `read`, a digest id for `digest`, an output key for `deliver`. |
| `issues` | `id` (`digest:period`) | One column per `Issue` field. `body` and `usage` are JSON. Added by `0002_digest_issues`; `draft_ref` by `0006_issue_drafts`. |
| `source_state` | `(source, partition, key)` | `value` (JSON), `version`, `expires_at`. |
| `tracker_migrations` | `id` | `applied_at`. |

| Index | Serves |
| --- | --- |
| `entries_due (source, wake_at, id) WHERE wake_at IS NOT NULL` | `listDueEntries` |
| `entries_timeline (listed_at, id) WHERE listed_at IS NOT NULL` | `listTimeline`, all sources (scanned backwards) |
| `entries_source_timeline (source, listed_at, id) WHERE listed_at IS NOT NULL` | `listTimeline` for one source |
| `deliveries_entry (entry_id, created_at, id)` | `listDeliveries`, `listDeliveriesOf` |
| `deliveries_route_state (route, state, updated_at, id)` | Three uses in `claimNextDelivery` (the busy check, the pace check and the probe), plus `listStaleSending` |
| `deliveries_route_pending (route, tier DESC, created_at, id) WHERE state = 'pending'` | The next pending row in `claimNextDelivery` |
| `issues_due (wake_at, id) WHERE wake_at IS NOT NULL` | `listDueIssues` |
| `issues_published (digest, period DESC) WHERE state = 'written'` | `listIssues`, the archive |
| Primary keys | Every key lookup and insert. Also `listVerdicts` (`entry_id` prefix) and `source_state` get and list (`(source, partition)` prefix, then key range). |

`listOpenIncidents` scans `incidents`. That table holds at most two rows per source and one per output.

Expired `source_state` rows are filtered out by every statement and stay in the table until a put replaces them. Nothing purges them yet.

## Atomicity

D1 has no interactive transactions. Every method below is either one statement or one `batch`, and a batch is one transaction. The argument rests on that, and on D1 executing each statement and each batch against one primary database instance. It does not rest on the race tests. Under `node:sqlite` the race tests show that one statement per method is enough. They do not exercise D1's own concurrency.

| Method | How it is atomic |
| --- | --- |
| `insertEntry`, `putReading`, `insertIssue` | `INSERT … ON CONFLICT (id) DO NOTHING RETURNING id`. A returned row means this call wrote. |
| `updateEntry`, `updateIssue` | `UPDATE … WHERE id = ? AND version = next.version - 1 RETURNING id` |
| `claimEntryForReading` | `UPDATE … SET status = 'reading', attempts + 1, wake_at, updated_at, version + 1 WHERE id = ? AND (status = 'queued' OR (status = 'reading' AND wake_at IS NOT NULL AND wake_at <= now)) RETURNING *` |
| `appendVerdict` | `INSERT INTO verdicts SELECT …, COALESCE(MAX(seq), 0) + 1 … FROM verdicts WHERE entry_id = ? RETURNING *`. The read of `MAX(seq)` and the insert are one statement. A duplicate would fail on the primary key, not be written. |
| `insertDelivery` | `INSERT … ON CONFLICT (id) DO UPDATE SET … WHERE deliveries.state = 'skipped' AND excluded.state = 'pending' RETURNING id`. A returned row means it inserted or revived. |
| `settleDelivery` | `UPDATE … WHERE id = ? AND state = 'sending' AND attempts = ? RETURNING id` |
| `replanDelivery` | `UPDATE … WHERE id = ? AND state IN ('sent', 'failed', 'unknown', 'expired') AND state = ? AND attempts = ? AND updated_at = ? RETURNING id`, with the previous row's state, attempts and time. A claim or a settle in between changes one of them, so the plan writes nothing. |
| `claimNextDelivery` | See below. |
| `claimPoll` | `INSERT … ON CONFLICT (source) DO UPDATE SET claimed_until = until WHERE next_poll_at <= now AND (claimed_until IS NULL OR claimed_until <= now) RETURNING *` |
| `recordPoll` | One upsert. `consecutive_failures` is reset or incremented in place. |
| `recordFailure` | One upsert with `RETURNING *`. A new incident is inserted with `failures = 1`, and every later failure adds 1. So `opened` is `failures === 1` in the returned row. That row is either the inserted row or the updated row, never both. |
| `recordSuccess` | `DELETE … RETURNING *`. Only the call that deleted the row gets it back. |
| `markIncidentAnnounced` | `UPDATE … SET announced_at WHERE subject = ? AND stage = ? AND opened_at = ? AND announced_at IS NULL RETURNING subject`. A returned row means this call marked it. `recordFailure`'s upsert never writes `announced_at`, so a repeat failure keeps the mark. |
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

The stores:

- D1 `batch()`: "D1 runs the statements in order in one SQLite transaction and commits them together. If a statement fails or D1 cannot commit the transaction, none of the changes in the batch take effect." (<https://developers.cloudflare.com/d1/worker-api/d1-database/#batch>)
- No interactive transactions: D1 "rejects SQL transaction control statements such as `BEGIN`, `COMMIT`, … when you execute them through a Worker binding", and "To commit multiple statements together, pass prepared statements to `env.DB.batch([...])`." (<https://developers.cloudflare.com/d1/sql-api/sql-statements/#transactions>)
- `RETURNING` and guarded updates: "check the condition and write in the same `UPDATE ... WHERE ... RETURNING ...` statement. D1 applies the check and the write together. If the `UPDATE` matches no rows, `first()` returns `null`." (<https://developers.cloudflare.com/d1/best-practices/query-d1/#conditional-atomic-updates>)
- `first()` returns `null` "If the query returns no rows" (<https://developers.cloudflare.com/d1/worker-api/prepared-statements/#first>). `batch()` returns one `D1Result` per statement, and its `results` is "`[]` if empty, or null if it does not apply" (<https://developers.cloudflare.com/d1/worker-api/return-object/>).
- `?NNN` ordered parameters are supported (<https://developers.cloudflare.com/d1/worker-api/prepared-statements/>).
- A query binds at most 100 parameters, and a Workers Paid invocation makes at most 1,000 queries, a batch counting as one (<https://developers.cloudflare.com/d1/platform/limits/>). So `getEntries`, `getReadings` and `listDeliveriesOf` bind their ids as one JSON array and read them with `IN (SELECT value FROM json_each(?1))`: one query, however many ids.
- Type conversion: numbers are stored as `REAL` or `INTEGER` and read back as numbers. Booleans become `0` and `1`. `undefined` is not supported. STRICT tables are recommended. (<https://developers.cloudflare.com/d1/worker-api/#type-conversion>)
- Single writer: "When using D1 without read replication, D1 routes all queries (both read and write) to a specific database instance … known as the primary database instance", and with replication, "All write queries are still forwarded to the primary database instance." (<https://developers.cloudflare.com/d1/best-practices/read-replication/>)
- Limits (<https://developers.cloudflare.com/d1/platform/limits/>):
  - 100 bound parameters per query. The widest statement here, `updateIssue`, binds 28.
  - 100 KB per SQL statement.
  - 2 MB per string, `BLOB` or row. A reading's document and an entry's facts must stay below this.
  - 100 columns per table.
  - 5 terms in a compound `SELECT`. None is used.
  - 1000 queries per Worker invocation on the paid plan, 50 on the free plan.
  - 30 seconds per query.

The other ports:

- Queues:
  - "`delaySeconds` (when sending or retrying): 24 hours" (<https://developers.cloudflare.com/queues/platform/limits/>).
  - `send(body, { contentType, delaySeconds })`: the delay "Must be an integer between 0 and 86400 (24 hours). Setting this value to zero will explicitly prevent the message from being delayed, even if there is a global (default) delay at the queue level". The `json` content type is the default.
  - A `MessageBatch` has `queue` and `messages`, and each message has `id`, `timestamp`, `body`, `attempts`, `ack()` and `retry()`.

  The last two points are from <https://developers.cloudflare.com/queues/configuration/javascript-apis/>. Messages are at most 128 KB, and a job is far smaller.
- R2:
  - `head` returns `null` "if the key does not exist".
  - `get` returns "`null` if the key does not exist".
  - `put` accepts `sha256` "to check the received object's integrity".
  - Writes are strongly consistent.

  All four are from <https://developers.cloudflare.com/r2/api/workers/workers-api-reference/>.
- `fetch` redirect modes: `manual` "Returns the redirect response without following it", and in Workers it returns "the actual status and headers so you can inspect or forward them".
  - `error` is only the default for compatibility dates on or after 2026-12-22, which is why this guard implements it itself.
  - With `follow`, Workers forward `Cookie` and other sensitive headers across origins.

  All of this is from <https://developers.cloudflare.com/workers/runtime-apis/request/>.
- DNS over HTTPS JSON format: a `GET` with `accept: application/dns-json`. The response holds `Status` (the DNS response code) and `Answer[].type` and `.data` (<https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/>).
- Subrequests: 50 per invocation on the free plan and 10,000 on the paid plan. "Each subrequest in a redirect chain counts against this limit" (<https://developers.cloudflare.com/workers/platform/limits/#subrequests>).

## Where D1 and `node:sqlite` may differ

The tests cannot settle these. Check them on the first deployment:

- **SQLite version and features.** The schema needs `STRICT` (SQLite 3.37). The statements need `RETURNING` (3.35), upsert with `DO UPDATE … WHERE`, `DELETE … RETURNING`, `RETURNING` on an upsert, and partial indexes. D1's docs recommend STRICT tables and show `UPDATE … RETURNING`. They do not state the SQLite version.
- **Batch results.** The `claimNextDelivery` batch relies on the `results` of an `UPDATE … RETURNING` inside `batch()` holding the returned rows.
- **Strings with NUL.** `node:sqlite` stores, compares and returns a key that contains `\u0000` intact, and a test pins this. Whether D1's binding keeps such a string intact is not documented.
- **Number binding.** `node:sqlite` binds every JS number as a double. STRICT `INTEGER` columns store integral values as integers either way. D1 documents both conversions.
- **Query count.** Whether a two-statement batch counts as one query or two toward the per-invocation limit is not documented.
- **Plan quality.** That D1's planner picks the partial indexes listed above is assumed, not observed. Check with `EXPLAIN QUERY PLAN` on D1.

## Worker runtime behavior not verified offline

The tests run on Node, so these points depend on workerd and are checked on the first deployment:

- **Secrets lookup.** `bindingSecrets` finds a secret with `Object.hasOwn(env, name)`. That assumes workerd's `env` holds each binding as an own property.
- **Encoded responses.** The guarded fetch rebuilds the `Response` with the upstream headers. When the body was decoded (for example from `content-encoding: gzip`), the `content-length` pre-check compares the compressed size, which errs toward allowing. The stream counter, which counts decoded bytes, stays the real cap.
- **Timeout during a body read.** `AbortSignal.timeout` should cut a `reader.read()` that is in progress. Node shows that the guard's own race does this. Whether workerd also aborts the underlying subrequest's body is not shown.
- **One `env` per isolate.** The entry points cache per `env` object. If the runtime handed each invocation a new `env`, every invocation would build again and run the two migration queries again: still correct, only slower. Check on the first deployment that `worker.ready` appears once per isolate, not on every invocation.
- **Queue names.** `batch.queue` is assumed to be the queue's name as configured in `wrangler.jsonc`.
- **Text bindings.** The redactor finds secret values with `Object.values(env)`, which assumes workerd's `env` holds each text binding as an own enumerable property. Check on the first deployment that a log line carrying a secret shows `[redacted]`.
- **Log fields.** Workers Logs documents field extraction for objects passed to `console.log`, not for a JSON string. Check on the first deployment whether the lines are searchable by field. If they are not, `write` can log the parsed object instead.
