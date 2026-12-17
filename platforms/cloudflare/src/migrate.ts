import { AppError } from "@tracker/kernel";
import type { Clock } from "@tracker/kernel";

import { MIGRATIONS } from "./schema.ts";
import type { Migration } from "./schema.ts";
import type { SqlDriver } from "./sql.ts";

const LEDGER = `CREATE TABLE IF NOT EXISTS tracker_migrations (
  id TEXT NOT NULL PRIMARY KEY,
  applied_at INTEGER NOT NULL
) STRICT`;

async function appliedIds(db: SqlDriver): Promise<Set<string>> {
  const rows = await db.prepare("SELECT id FROM tracker_migrations").all();
  return new Set(rows.map((row) => String(row["id"])));
}

export interface MigrationGap {
  // Known to this code and not applied to the database.
  readonly missing: readonly string[];
  // Applied to the database and unknown to this code, which is older.
  readonly unknown: readonly string[];
}

/**
 * Where the database's migrations and this code's differ, read without changing anything: a tool
 * that reaches the database outside the Worker checks this first, as `migrate` does before the
 * Worker serves.
 */
export async function migrationGap(
  db: SqlDriver,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<MigrationGap> {
  const applied = await appliedIds(db);
  const known = new Set(migrations.map((migration) => migration.id));
  return {
    missing: [...known].filter((id) => !applied.has(id)),
    unknown: [...applied].filter((id) => !known.has(id)),
  };
}

/**
 * Applies the migrations not yet recorded, in order, and returns the ids it applied. Safe to run
 * on every deploy, and concurrently: each migration and its ledger row commit in one batch, and
 * the ledger insert is the batch's first statement, so a second runner's batch fails on the
 * ledger's primary key and rolls back whole.
 */
export async function migrate(
  db: SqlDriver,
  clock: Clock,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<readonly string[]> {
  await db.prepare(LEDGER).run();
  const applied = await appliedIds(db);
  const known = new Set(migrations.map((migration) => migration.id));
  const unknown = [...applied].filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new AppError("invalid_config", "The database has migrations this code does not know", {
      details: { unknown },
    });
  }
  const ran: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    try {
      await db.batch([
        db
          .prepare("INSERT INTO tracker_migrations (id, applied_at) VALUES (?1, ?2)")
          .bind(migration.id, clock.now()),
        ...migration.statements.map((sql) => db.prepare(sql)),
      ]);
      ran.push(migration.id);
    } catch (error) {
      if (!(await appliedIds(db)).has(migration.id)) {
        throw new AppError("internal", `Migration ${migration.id} failed`, { cause: error });
      }
    }
  }
  return ran;
}
