import { DatabaseSync } from "node:sqlite";
import type { StatementSync } from "node:sqlite";

import { AppError } from "@tracker/kernel";

import type { SqlDriver, SqlRow, SqlStatement, SqlValue } from "./sql.ts";

/**
 * The driver over Node's built-in SQLite, so that the statements written for D1 run offline in
 * tests. Every method does its work synchronously before it returns a promise, so each statement
 * and each batch is atomic with respect to every other, as on D1. A statement is prepared only
 * when it runs, as on D1, so that a batch can create a table and then use it.
 */
export function nodeSqliteDriver(db: DatabaseSync = new DatabaseSync(":memory:")): SqlDriver {
  const cache = new Map<string, StatementSync>();
  const owned = new WeakMap<SqlStatement, { sql: string; values: readonly SqlValue[] }>();

  const prepared = (sql: string): StatementSync => {
    let statement = cache.get(sql);
    if (statement === undefined) {
      statement = db.prepare(sql);
      cache.set(sql, statement);
    }
    return statement;
  };

  // Rows come back with a null prototype; callers compare plain objects.
  const rows = (sql: string, values: readonly SqlValue[]): SqlRow[] =>
    prepared(sql)
      .all(...values)
      .map((row) => ({ ...row }));

  const make = (sql: string, values: readonly SqlValue[]): SqlStatement => {
    const statement: SqlStatement = {
      bind: (...next) => make(sql, next),
      first: async () => rows(sql, values)[0] ?? null,
      all: async () => rows(sql, values),
      run: async () => ({ changes: Number(prepared(sql).run(...values).changes) }),
    };
    owned.set(statement, { sql, values });
    return statement;
  };

  return {
    prepare: (sql) => make(sql, []),
    async batch(statements) {
      const parts = statements.map((statement) => {
        const part = owned.get(statement);
        if (part === undefined) {
          throw new AppError("internal", "A batch statement was not prepared by this driver");
        }
        return part;
      });
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = parts.map((part) => rows(part.sql, part.values));
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
