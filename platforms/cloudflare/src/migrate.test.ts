import assert from "node:assert/strict";
import { test } from "node:test";

import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH, fakeHash } from "@tracker/engine/testing";

import { d1EngineStore } from "./engine-store.ts";
import { migrate, migrationGap } from "./migrate.ts";
import { nodeSqliteDriver } from "./node-sqlite.ts";
import { MIGRATIONS } from "./schema.ts";

const clock = manualClock(TEST_EPOCH);

async function tables(db: ReturnType<typeof nodeSqliteDriver>): Promise<string[]> {
  const rows = await db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    .all();
  return rows.map((row) => String(row["name"]));
}

test("migrate applies every migration once and records it with the injected time", async () => {
  const db = nodeSqliteDriver();
  assert.deepStrictEqual(
    await migrate(db, clock),
    MIGRATIONS.map((migration) => migration.id),
  );
  assert.deepStrictEqual(await migrate(db, clock), []);
  assert.deepStrictEqual(await tables(db), [
    "deliveries",
    "entries",
    "incidents",
    "issues",
    "readings",
    "schedule",
    "source_state",
    "tracker_migrations",
    "verdicts",
  ]);
  assert.deepStrictEqual(
    await db.prepare("SELECT * FROM tracker_migrations").all(),
    MIGRATIONS.map((migration) => ({ id: migration.id, applied_at: TEST_EPOCH })),
  );
});

async function columns(db: ReturnType<typeof nodeSqliteDriver>, table: string): Promise<string[]> {
  const rows = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
  return rows.map((row) => String(row["name"]));
}

test("migrations are numbered in the order they apply, past the numbers folded into the baseline", () => {
  const numbers = MIGRATIONS.map((migration) => Number(migration.id.slice(0, 4)));
  assert.ok(numbers.slice(1).every((number, index) => number > (numbers[index] ?? number)));
  assert.ok(numbers.slice(2).every((number) => number > 4));
});

test("a database at production's ledger gains the issue drafts and nothing else", async () => {
  const db = nodeSqliteDriver();
  const applied = ["0001_engine_store", "0002_digest_issues", "0005_reread"];
  await migrate(
    db,
    clock,
    MIGRATIONS.filter((migration) => applied.includes(migration.id)),
  );
  assert.deepStrictEqual(await migrate(db, clock), ["0006_issue_drafts"]);
  assert.equal((await columns(db, "issues")).at(-1), "draft_ref");
});

test("the schema is the baseline, the digest issues, the re-read columns and the issue drafts", async () => {
  assert.deepStrictEqual(
    MIGRATIONS.map((migration) => migration.id),
    ["0001_engine_store", "0002_digest_issues", "0005_reread", "0006_issue_drafts"],
  );
  const db = nodeSqliteDriver();
  await migrate(db, clock);
  assert.deepStrictEqual(await columns(db, "incidents"), [
    "subject",
    "stage",
    "opened_at",
    "last_failed_at",
    "failures",
    "last_error_code",
    "last_message",
    "announced_at",
  ]);
  const entries = await columns(db, "entries");
  assert.deepStrictEqual(entries.slice(-5), [
    "origin_name",
    "origin_icon",
    "figure",
    "pulse",
    "reread",
  ]);
  assert.ok(!entries.includes("subject"));
  assert.equal((await columns(db, "deliveries")).at(-1), "reread");
  assert.equal((await columns(db, "issues")).at(-1), "draft_ref");
});

test("rows written before the re-read columns read back with no request", async () => {
  const db = nodeSqliteDriver();
  await migrate(
    db,
    clock,
    MIGRATIONS.filter((migration) => migration.id < "0005"),
  );
  const id = fakeHash("entry");
  await db
    .prepare(
      `INSERT INTO entries
        (id, source, key, url, title, published_at, tags, facts, revision, read_revision, status,
          outcome, tier, reading_id, listed_at, attempts, wake_at, first_seen_at, updated_at,
          version, origin_name, origin_icon, figure)
        VALUES (?1, 'changelog', 'k', 'https://example.com/k', 'Title', NULL, '[]', '{}', 1, 1,
          'listed', 'timeline', NULL, NULL, 1, 1, NULL, 1, 1, 2, 'openai/codex', NULL, NULL)`,
    )
    .bind(id)
    .run();
  await db
    .prepare(
      `INSERT INTO deliveries
        (id, entry_id, output, route, tier, state, skipped_reason, attempts, not_before,
          expires_at, dry_run, provider_message_id, last_error_code, created_at, updated_at)
        VALUES (?1, ?2, 'news', 'changelog>news', 1, 'sent', NULL, 1, NULL, 9, 0, '12', NULL,
          1, 2)`,
    )
    .bind(fakeHash("delivery"), id)
    .run();
  assert.deepStrictEqual(await migrate(db, clock), ["0005_reread", "0006_issue_drafts"]);
  const store = d1EngineStore(db);
  assert.equal((await store.getEntry(id))?.reread, null);
  assert.equal((await store.getDelivery(fakeHash("delivery")))?.reread, null);
});

test("an entry round-trips its origin, figure and pulse through the baseline", async () => {
  const db = nodeSqliteDriver();
  await migrate(db, clock);
  const insert = `INSERT INTO entries
    (id, source, key, url, title, published_at, tags, facts, revision, read_revision, status,
      outcome, tier, reading_id, listed_at, attempts, wake_at, first_seen_at, updated_at, version,
      origin_name, origin_icon, figure)
    VALUES (?1, 'changelog', 'k', 'https://example.com/k', 'Title', NULL, '[]', '{}', 1, 1,
      'listed', 'timeline', NULL, NULL, 1, 1, NULL, 1, 1, 2, 'openai/codex', NULL, '1.2.0')`;
  const id = fakeHash("entry");
  await db.prepare(insert).bind(id).run();
  const store = d1EngineStore(db);
  const entry = await store.getEntry(id);
  assert.deepStrictEqual(
    [entry?.origin, entry?.figure, entry?.pulse, entry?.version],
    [{ name: "openai/codex", icon: null }, "1.2.0", null, 2],
  );
  const pulse = { values: [1, 2.5], at: 3 };
  await store.setEntryPulse(id, pulse);
  assert.deepStrictEqual((await store.getEntry(id))?.pulse, pulse);
});

test("migrate refuses a database that recorded the incremental migrations folded into the baseline", async () => {
  for (const id of [
    "0002_incident_announcements",
    "0003_incident_subjects",
    "0004_entry_presentation",
  ]) {
    const db = nodeSqliteDriver();
    await migrate(db, clock, [...MIGRATIONS, { id, statements: [] }]);
    await assert.rejects(migrate(db, clock), { code: "invalid_config" }, id);
  }
});

test("migrate applies only what is new, in order", async () => {
  const db = nodeSqliteDriver();
  const first = [{ id: "a", statements: ["CREATE TABLE one (x INTEGER) STRICT"] }];
  const both = [...first, { id: "b", statements: ["ALTER TABLE one ADD COLUMN y INTEGER"] }];
  assert.deepStrictEqual(await migrate(db, clock, first), ["a"]);
  assert.deepStrictEqual(await migrate(db, clock, both), ["b"]);
  assert.deepStrictEqual(await migrate(db, clock, both), []);
});

test("concurrent runs apply each migration once", async () => {
  const db = nodeSqliteDriver();
  const migrations = [{ id: "a", statements: ["CREATE TABLE one (x INTEGER) STRICT"] }];
  const runs = await Promise.all([1, 2, 3].map(() => migrate(db, clock, migrations)));
  assert.deepStrictEqual(runs.flat(), ["a"]);
});

test("a failing migration rolls back whole and is not recorded", async () => {
  const db = nodeSqliteDriver();
  const broken = [
    { id: "a", statements: ["CREATE TABLE one (x INTEGER) STRICT", "CREATE TABLE one (y)"] },
  ];
  await assert.rejects(migrate(db, clock, broken), { code: "internal" });
  assert.deepStrictEqual(await tables(db), ["tracker_migrations"]);
  assert.deepStrictEqual(await db.prepare("SELECT * FROM tracker_migrations").all(), []);
});

test("migrate refuses a database that has migrations this code does not know", async () => {
  const db = nodeSqliteDriver();
  await migrate(db, clock, [{ id: "future", statements: [] }]);
  await assert.rejects(migrate(db, clock, []), { code: "invalid_config" });
});

test("the gap names the migrations missing on either side, and changes nothing", async () => {
  const db = nodeSqliteDriver();
  const a = { id: "a", statements: ["CREATE TABLE one (x INTEGER) STRICT"] };
  const b = { id: "b", statements: [] };
  await migrate(db, clock, [a]);
  assert.deepStrictEqual(await migrationGap(db, [a]), { missing: [], unknown: [] });
  assert.deepStrictEqual(await migrationGap(db, [a, b]), { missing: ["b"], unknown: [] });
  assert.deepStrictEqual(await migrationGap(db, [b]), { missing: ["b"], unknown: ["a"] });
  assert.deepStrictEqual(await migrationGap(db, [a, b]), { missing: ["b"], unknown: [] });
});
