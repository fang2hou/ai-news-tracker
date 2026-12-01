import type { LogFields, LogLevel, Logger } from "@tracker/kernel";

export interface LogRecord {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: LogFields;
}

export interface RecordingLogger extends Logger {
  // Every record from this logger and its children, in order, with child fields merged in.
  readonly records: readonly LogRecord[];
}

export function recordingLogger(): RecordingLogger {
  const records: LogRecord[] = [];
  const make = (bound: LogFields): Logger => {
    const emit =
      (level: LogLevel) =>
      (event: string, fields: LogFields = {}): void => {
        records.push({ level, event, fields: { ...bound, ...fields } });
      };
    return {
      debug: emit("debug"),
      info: emit("info"),
      warn: emit("warn"),
      error: emit("error"),
      child: (fields) => make({ ...bound, ...fields }),
    };
  };
  return Object.assign(make({}), { records });
}
