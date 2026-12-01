import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH, engineStoreContract, sourceStateContract } from "@tracker/engine/testing";

import { d1EngineStore } from "./engine-store.ts";
import { migrate } from "./migrate.ts";
import { nodeSqliteDriver } from "./node-sqlite.ts";
import { d1SourceState } from "./source-state.ts";
import { d1Driver } from "./sql.ts";
import type { D1Database, D1PreparedStatement, SqlDriver } from "./sql.ts";

// A D1 binding over node:sqlite, shaped as the Workers runtime returns results, so the contract
// suites also run through `d1Driver`.
function fakeD1(db = new DatabaseSync(":memory:")): D1Database {
  const statement = (sql: string, values: readonly unknown[]): D1PreparedStatement => {
    const rows = (): Record<string, unknown>[] =>
      db
        .prepare(sql)
        .all(...(values as never[]))
        .map((row) => ({ ...row }));
    return {
      bind: (...next) => statement(sql, next),
      first: async () => rows()[0] ?? null,
      all: async () => ({ results: rows() }),
      run: async () => ({
        meta: { changes: Number(db.prepare(sql).run(...(values as never[])).changes) },
      }),
    };
  };
  const owned = new WeakMap<D1PreparedStatement, { sql: string; values: readonly unknown[] }>();
  return {
    prepare(sql) {
      const make = (values: readonly unknown[]): D1PreparedStatement => {
        const inner = statement(sql, values);
        const wrapped = { ...inner, bind: (...next: unknown[]) => make(next) };
        owned.set(wrapped, { sql, values });
        return wrapped;
      };
      return make([]);
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((s) => {
          const part = owned.get(s);
          assert.ok(part);
          return {
            results: db
              .prepare(part.sql)
              .all(...(part.values as never[]))
              .map((row) => ({ ...row })),
          };
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const drivers: Readonly<Record<string, () => SqlDriver>> = {
  "node:sqlite": () => nodeSqliteDriver(),
  "d1Driver over a fake binding": () => d1Driver(fakeD1()),
};

for (const [name, driver] of Object.entries(drivers)) {
  const migrated = async (): Promise<SqlDriver> => {
    const db = driver();
    await migrate(db, manualClock(TEST_EPOCH));
    return db;
  };
  engineStoreContract(`d1EngineStore, ${name}`, async () => d1EngineStore(await migrated()));
  sourceStateContract(`d1SourceState, ${name}`, async (clock) =>
    d1SourceState(await migrated(), clock),
  );
}

test("a state key keeps a NUL character and sorts by code point around it", async () => {
  const db = nodeSqliteDriver();
  await migrate(db, manualClock(TEST_EPOCH));
  const state = d1SourceState(db, manualClock(TEST_EPOCH))("alpha");
  for (const key of ["a\u0000b", "a", "a\u0000", "a\u0001"]) await state.put("p", key, key);
  assert.deepStrictEqual(
    (await state.list("p")).map((row) => row.key),
    ["a", "a\u0000", "a\u0000b", "a\u0001"],
  );
  assert.equal((await state.get("p", "a\u0000b"))?.value, "a\u0000b");
});

test("a timeline cursor that this store did not issue is invalid data", async () => {
  const db = nodeSqliteDriver();
  await migrate(db, manualClock(TEST_EPOCH));
  const store = d1EngineStore(db);
  const id = "a".repeat(64);
  const malformed = [
    "",
    "nope",
    `${TEST_EPOCH}`,
    `${TEST_EPOCH}:`,
    `${TEST_EPOCH}:abc`,
    `${TEST_EPOCH}:${id.toUpperCase()}`,
    `${TEST_EPOCH}:${id}:extra`,
    ` ${TEST_EPOCH}:${id}`,
    `-1:${id}`,
    `1.5:${id}`,
    `1e3:${id}`,
    `${"9".repeat(30)}:${id}`,
    `${TEST_EPOCH}:${id}\n`,
    "'; DROP TABLE entries; --",
  ];
  for (const cursor of malformed) {
    await assert.rejects(
      store.listTimeline({ limit: 1, cursor }),
      { code: "invalid_data" },
      cursor,
    );
  }
  assert.deepStrictEqual(await store.listTimeline({ limit: 1, cursor: `${TEST_EPOCH}:${id}` }), {
    entries: [],
    cursor: null,
  });
});
