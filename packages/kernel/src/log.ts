import { AppError } from "./errors.ts";
import { systemClock } from "./clock.ts";
import type { Clock } from "./clock.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

export interface Redactor {
  // Registers a secret value so that it is removed from every later record.
  add(secret: string): void;
  redact(value: unknown): unknown;
}

const REDACTED = "[redacted]";
const SENSITIVE_KEY = /authorization|cookie|password|secret|token|webhook|api[-_]?key|signature/iu;
// Shorter values would blank out ordinary words wherever they appear.
const MIN_SECRET_LENGTH = 6;
const MAX_DEPTH = 6;

export function createRedactor(secrets: Iterable<string> = []): Redactor {
  const known = new Set<string>();
  const add = (secret: string): void => {
    if (secret.length >= MIN_SECRET_LENGTH) known.add(secret);
  };
  for (const secret of secrets) add(secret);

  const text = (value: string): string => {
    let out = value;
    for (const secret of known) out = out.replaceAll(secret, REDACTED);
    return out;
  };

  const walk = (value: unknown, depth: number, seen: Set<object>): unknown => {
    if (typeof value === "string") return text(value);
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "function" || typeof value === "symbol") return undefined;
    if (typeof value !== "object" || value === null) return value;
    if (seen.has(value)) return "[circular]";
    if (depth >= MAX_DEPTH) return "[truncated]";
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1, seen));
      const source = value instanceof Error ? errorFields(value) : value;
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(source)) {
        out[key] = SENSITIVE_KEY.test(key) ? REDACTED : walk(item, depth + 1, seen);
      }
      return out;
    } finally {
      seen.delete(value);
    }
  };

  return { add, redact: (value) => walk(value, 0, new Set()) };
}

function errorFields(error: Error): Record<string, unknown> {
  return {
    name: error.name,
    message: error.message,
    ...(error instanceof AppError
      ? { code: error.code, kind: error.kind, details: error.details }
      : {}),
    ...(error.cause === undefined ? {} : { cause: error.cause }),
    stack: error.stack,
  };
}

const LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"];

export interface ConsoleLoggerOptions {
  readonly level?: LogLevel;
  readonly redactor?: Redactor;
  readonly clock?: Clock;
  readonly write?: (level: LogLevel, line: string) => void;
}

// One JSON object per line. Every field value passes through the redactor before it is written.
export function consoleLogger(options: ConsoleLoggerOptions = {}): Logger {
  const threshold = LEVELS.indexOf(options.level ?? "info");
  const redactor = options.redactor ?? createRedactor();
  const clock = options.clock ?? systemClock;
  const write = options.write ?? writeToConsole;

  const make = (bound: LogFields): Logger => {
    const emit = (level: LogLevel, event: string, fields: LogFields = {}): void => {
      if (LEVELS.indexOf(level) < threshold) return;
      const record = redactor.redact({
        ...bound,
        ...fields,
        time: new Date(clock.now()).toISOString(),
        level,
        event,
      });
      write(level, JSON.stringify(record));
    };
    return {
      debug: (event, fields) => emit("debug", event, fields),
      info: (event, fields) => emit("info", event, fields),
      warn: (event, fields) => emit("warn", event, fields),
      error: (event, fields) => emit("error", event, fields),
      child: (fields) => make({ ...bound, ...fields }),
    };
  };
  return make({});
}

function writeToConsole(level: LogLevel, line: string): void {
  console[level === "info" ? "log" : level](line);
}
