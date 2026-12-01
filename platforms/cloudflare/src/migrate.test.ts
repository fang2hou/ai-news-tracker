import assert from "node:assert/strict";
import { test } from "node:test";

import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH } from "@tracker/engine/testing";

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

test("0003 keys incidents by subject and drops delivery incidents keyed by source", async () => {
  const db = nodeSqliteDriver();
  const before = MIGRATIONS.filter((migration) => migration.id < "0003");
  assert.equal(before.length, 2);
  await migrate(db, clock, before);
  const insert = `INSERT INTO incidents
    (source, stage, opened_at, last_failed_at, failures, last_error_code, last_message)
    VALUES (?1, ?2, 1, 1, 1, 'timeout', '')`;
  for (const stage of ["poll", "read", "deliver"]) {
    await db.prepare(insert).bind("alpha", stage).run();
  }
  assert.deepStrictEqual(await migrate(db, clock), ["0003_incident_subjects"]);
  assert.deepStrictEqual(
    await db.prepare("SELECT subject, stage FROM incidents ORDER BY stage").all(),
    [
      { subject: "alpha", stage: "poll" },
      { subject: "alpha", stage: "read" },
    ],
  );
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
