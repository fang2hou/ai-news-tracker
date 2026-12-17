import { AppError } from "@tracker/kernel";
import type { SqlDriver, SqlRow, SqlStatement, SqlValue } from "@tracker/platform-cloudflare";

// The production database, as `wrangler.jsonc` names it.
export const D1_DATABASE = "ai-news-tracker";

/**
 * Runs one SQL text against the production database and returns what Wrangler printed for it:
 * `wrangler d1 execute <database> --remote --json --command <sql>`.
 */
export type WranglerD1 = (sql: string) => Promise<string>;

// The SQL text Wrangler is given: `wrangler d1 execute --command` takes no bound values, so each
// `?N` outside a quoted string or identifier becomes the literal of the Nth value.
export function inlineSql(sql: string, values: readonly SqlValue[]): string {
  let out = "";
  let index = 0;
  while (index < sql.length) {
    const char = sql[index] ?? "";
    if (char === "'" || char === '"') {
      const end = closing(sql, index, char);
      out += sql.slice(index, end);
      index = end;
      continue;
    }
    const slot = char === "?" ? /^\?(\d+)/u.exec(sql.slice(index)) : null;
    if (slot === null) {
      out += char;
      index += 1;
      continue;
    }
    const position = Number(slot[1]);
    if (position < 1 || position > values.length) {
      throw new AppError(
        "internal",
        `The statement names ?${position} with ${values.length} values`,
      );
    }
    out += literal(values[position - 1] ?? null);
    index += slot[0].length;
  }
  return out;
}

// The index just past the quote that closes the one at `start`; a doubled quote is an escape.
function closing(sql: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === quote) {
      if (sql[index + 1] !== quote) return index + 1;
      index += 2;
    } else {
      index += 1;
    }
  }
  throw new AppError("internal", "The statement has an unclosed quote");
}

function literal(value: SqlValue): string {
  if (value === null) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new AppError("internal", "A bound number is not finite");
    return String(value);
  }
  // SQLite ends a string at NUL however it is quoted; stored text never holds one.
  if (value.includes("\u0000")) throw new AppError("invalid_data", "A bound string holds NUL");
  return `'${value.replaceAll("'", "''")}'`;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? (Reflect.get(value, key) as unknown)
    : undefined;
}

interface Ran {
  readonly rows: readonly SqlRow[];
  readonly changes: number;
}

// The rows of the one statement Wrangler ran and how many it changed, or the error it reported.
function resultOf(printed: string): Ran {
  let parsed: unknown;
  try {
    parsed = JSON.parse(printed);
  } catch {
    throw new AppError("upstream_unavailable", "Wrangler printed no JSON answer");
  }
  const error = field(parsed, "error");
  if (error !== undefined) {
    const notes = field(error, "notes");
    const detail = Array.isArray(notes)
      ? notes
          .map((note) => field(note, "text"))
          .filter((text): text is string => typeof text === "string")
          .join(" ")
      : "";
    const text = field(error, "text");
    throw new AppError(
      "upstream_rejected",
      `D1 refused the statement: ${typeof text === "string" ? text : "no message"} ${detail}`.trim(),
    );
  }
  const [first] = Array.isArray(parsed) ? (parsed as unknown[]) : [];
  const results = field(first, "results");
  if (parsed === null || !Array.isArray(parsed) || parsed.length !== 1 || !Array.isArray(results)) {
    throw new AppError("upstream_unavailable", "Wrangler's answer holds no single result");
  }
  if (field(first, "success") !== true) {
    throw new AppError("upstream_rejected", "D1 did not run the statement");
  }
  const changes = field(field(first, "meta"), "changes");
  return {
    rows: results.filter(
      (row): row is SqlRow => typeof row === "object" && row !== null && !Array.isArray(row),
    ),
    changes: typeof changes === "number" ? changes : 0,
  };
}

/**
 * The store driver over Wrangler, for an operator's command on the production database. Each
 * statement is one Wrangler call, so it is atomic on D1 as a bound statement would be. A batch is
 * refused: Wrangler gives no transaction around separate commands.
 */
export function wranglerDriver(run: WranglerD1): SqlDriver {
  const make = (sql: string, values: readonly SqlValue[]): SqlStatement => {
    const ran = async (): Promise<Ran> => resultOf(await run(inlineSql(sql, values)));
    return {
      bind: (...next) => make(sql, next),
      first: async () => (await ran()).rows[0] ?? null,
      all: async () => (await ran()).rows,
      run: async () => ({ changes: (await ran()).changes }),
    };
  };
  return {
    prepare: (sql) => make(sql, []),
    batch: () => Promise.reject(new AppError("internal", "Wrangler runs no batch")),
  };
}
