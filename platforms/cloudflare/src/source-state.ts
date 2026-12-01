import { parse } from "@tracker/kernel";
import type { Clock } from "@tracker/kernel";
import { storedSchema } from "@tracker/engine";
import type { SourceState, Stored } from "@tracker/engine";

import type { SqlDriver, SqlRow, SqlValue } from "./sql.ts";

const DEFAULT_LIMIT = 100;
const LIVE = "(expires_at IS NULL OR expires_at > ?4)";
const KEY = "source = ?1 AND partition = ?2 AND key = ?3";

// Parameters for every put: ?1 source, ?2 partition, ?3 key, ?4 now, ?5 value, ?6 expiresAt.
const PUT = `INSERT INTO source_state (source, partition, key, value, version, expires_at)
  VALUES (?1, ?2, ?3, ?5, 1, ?6)
  ON CONFLICT (source, partition, key) DO UPDATE SET
    value = ?5, expires_at = ?6,
    version = CASE WHEN ${LIVE.replaceAll("expires_at", "source_state.expires_at")}
      THEN source_state.version + 1 ELSE 1 END
  RETURNING version`;

// An expired row counts as missing, so it may be replaced as if it were not there.
const CREATE = `INSERT INTO source_state (source, partition, key, value, version, expires_at)
  VALUES (?1, ?2, ?3, ?5, 1, ?6)
  ON CONFLICT (source, partition, key) DO UPDATE SET value = ?5, expires_at = ?6, version = 1
  WHERE NOT ${LIVE.replaceAll("expires_at", "source_state.expires_at")}
  RETURNING version`;

const REPLACE = `UPDATE source_state SET value = ?5, expires_at = ?6, version = version + 1
  WHERE ${KEY} AND version = ?7 AND ${LIVE}
  RETURNING version`;

function toStored(row: SqlRow): Stored {
  const value = row["value"];
  return parse(
    storedSchema,
    {
      key: row["key"],
      value: typeof value === "string" ? JSON.parse(value) : value,
      version: row["version"],
    },
    "stored source state",
  );
}

/**
 * `SourceState` over SQLite as D1 runs it: one table keyed by (source, partition, key). Time
 * comes only from `clock`. Expired rows are filtered in every statement and left in place until
 * a put replaces them.
 */
export function d1SourceState(db: SqlDriver, clock: Clock): (source: string) => SourceState {
  return (source) => ({
    async get(partition, key) {
      const row = await db
        .prepare(`SELECT key, value, version FROM source_state WHERE ${KEY} AND ${LIVE}`)
        .bind(source, partition, key, clock.now())
        .first();
      return row === null ? null : toStored(row);
    },

    async put(partition, key, value, opts) {
      const bound: SqlValue[] = [
        source,
        partition,
        key,
        clock.now(),
        JSON.stringify(value),
        opts?.expiresAt ?? null,
      ];
      const ifVersion = opts?.ifVersion;
      const sql = ifVersion === undefined ? PUT : ifVersion === 0 ? CREATE : REPLACE;
      if (ifVersion !== undefined && ifVersion !== 0) bound.push(ifVersion);
      const row = await db
        .prepare(sql)
        .bind(...bound)
        .first();
      return row !== null;
    },

    async delete(partition, key) {
      await db.prepare(`DELETE FROM source_state WHERE ${KEY}`).bind(source, partition, key).run();
    },

    async list(partition, range = {}) {
      const where = [`source = ?1 AND partition = ?2 AND ${LIVE.replace("?4", "?3")}`];
      const bound: SqlValue[] = [source, partition, clock.now(), range.limit ?? DEFAULT_LIMIT];
      if (range.from !== undefined) {
        bound.push(range.from);
        where.push(`key >= ?${bound.length}`);
      }
      if (range.to !== undefined) {
        bound.push(range.to);
        where.push(`key < ?${bound.length}`);
      }
      const rows = await db
        .prepare(
          `SELECT key, value, version FROM source_state WHERE ${where.join(" AND ")}
            ORDER BY key ${range.reverse === true ? "DESC" : "ASC"} LIMIT ?4`,
        )
        .bind(...bound)
        .all();
      return rows.map(toStored);
    },
  });
}
