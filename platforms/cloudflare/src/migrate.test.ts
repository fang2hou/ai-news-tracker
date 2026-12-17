import assert from "node:assert/strict";
import { test } from "node:test";

import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH, fakeHash } from "@tracker/engine/testing";

import { d1EngineStore } from "./engine-store.ts";
import { migrate } from "./migrate.ts";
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

test("the schema is the baseline migration and the digest issues", async () => {
  assert.deepStrictEqual(
    MIGRATIONS.map((migration) => migration.id),
    ["0001_engine_store", "0002_digest_issues"],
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
  assert.deepStrictEqual(entries.slice(-4), ["origin_name", "origin_icon", "figure", "pulse"]);
  assert.ok(!entries.includes("subject"));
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
