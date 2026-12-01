import { AppError } from "@tracker/kernel";

export type SqlValue = string | number | null;
// Column values as the database returns them; stores check them through the engine schemas.
export type SqlRow = Readonly<Record<string, unknown>>;

/**
 * The part of a SQL database the stores use. Each statement, and each batch, runs atomically
 * with respect to every other statement and batch on the same database.
 */
export interface SqlStatement {
  bind(...values: readonly SqlValue[]): SqlStatement;
  first(): Promise<SqlRow | null>;
  all(): Promise<readonly SqlRow[]>;
  run(): Promise<{ readonly changes: number }>;
}

export interface SqlDriver {
  prepare(sql: string): SqlStatement;
  /** Runs the statements in order in one transaction and returns each statement's rows. */
  batch(statements: readonly SqlStatement[]): Promise<readonly (readonly SqlRow[])[]>;
}

// The structural slice of Cloudflare's D1 binding the driver needs, so that no package depends
// on the Workers type definitions.
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<{ readonly results: readonly Record<string, unknown>[] }>;
  run(): Promise<{ readonly meta: { readonly changes: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(
    statements: D1PreparedStatement[],
  ): Promise<readonly { readonly results?: readonly Record<string, unknown>[] | null }[]>;
}

/**
 * The driver over a D1 binding. Use the plain binding, never a `withSession` view: a read
 * replica may lag the primary, and every claim in the stores depends on reading the latest write.
 */
export function d1Driver(db: D1Database): SqlDriver {
  const inner = new WeakMap<SqlStatement, D1PreparedStatement>();

  const wrap = (statement: D1PreparedStatement): SqlStatement => {
    const wrapped: SqlStatement = {
      bind: (...values) => wrap(statement.bind(...values)),
      first: () => statement.first(),
      all: async () => (await statement.all()).results,
      run: async () => ({ changes: (await statement.run()).meta.changes }),
    };
    inner.set(wrapped, statement);
    return wrapped;
  };

  return {
    prepare: (sql) => wrap(db.prepare(sql)),
    async batch(statements) {
      const unwrapped = statements.map((statement) => {
        const d1 = inner.get(statement);
        if (d1 === undefined) {
          throw new AppError("internal", "A batch statement was not prepared by this driver");
        }
        return d1;
      });
      const results = await db.batch(unwrapped);
      return results.map((result) => result.results ?? []);
    },
  };
}
