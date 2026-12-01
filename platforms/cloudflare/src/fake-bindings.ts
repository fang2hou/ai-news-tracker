import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

import { AppError } from "@tracker/kernel";

import type { R2Bucket } from "./blobs.ts";
import type { Queue } from "./queue.ts";
import type { D1Database, D1PreparedStatement } from "./sql.ts";

// Bindings for tests of the entry points, shaped as the Workers runtime returns results. Not
// exported from the package: a Worker never loads `node:sqlite`.

export interface FakeD1 extends D1Database {
  // Every statement run, in order.
  readonly statements: string[];
  // While set, every statement fails, as an unreachable database would.
  failing: boolean;
}

function bound(values: readonly unknown[]): SQLInputValue[] {
  return values.map((value) => {
    if (value === null || typeof value === "string" || typeof value === "number") return value;
    throw new Error(`D1 binds strings, numbers and null, not ${typeof value}`);
  });
}

export function fakeD1(db = new DatabaseSync(":memory:")): FakeD1 {
  const owned = new WeakMap<D1PreparedStatement, { sql: string; values: readonly unknown[] }>();

  const rows = (sql: string, values: readonly unknown[]): Record<string, unknown>[] => {
    if (fake.failing) throw new AppError("upstream_unavailable", "D1 is unreachable");
    fake.statements.push(sql);
    return db
      .prepare(sql)
      .all(...bound(values))
      .map((row) => ({ ...row }));
  };

  const statement = (sql: string, values: readonly unknown[]): D1PreparedStatement => {
    const made: D1PreparedStatement = {
      bind: (...next) => statement(sql, next),
      first: async () => rows(sql, values)[0] ?? null,
      all: async () => ({ results: rows(sql, values) }),
      run: async () => {
        rows(sql, values);
        return { meta: { changes: Number(db.prepare("SELECT changes() AS n").get()?.["n"]) } };
      },
    };
    owned.set(made, { sql, values });
    return made;
  };

  const fake: FakeD1 = {
    statements: [],
    failing: false,
    prepare: (sql) => statement(sql, []),
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((one) => {
          const part = owned.get(one);
          if (part === undefined) throw new Error("A statement this fake did not prepare");
          return { results: rows(part.sql, part.values) };
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return fake;
}

export function fakeR2(): R2Bucket {
  const objects = new Map<string, ArrayBuffer>();
  return {
    head: async (key) => (objects.has(key) ? {} : null),
    async get(key) {
      const value = objects.get(key);
      return value === undefined ? null : { arrayBuffer: async () => value.slice(0) };
    },
    async put(key, value) {
      objects.set(key, value.slice(0));
      return {};
    },
  };
}

export interface FakeQueue extends Queue {
  readonly sent: unknown[];
}

export function fakeQueue(): FakeQueue {
  const sent: unknown[] = [];
  return {
    sent,
    async send(body) {
      sent.push(body);
    },
  };
}
