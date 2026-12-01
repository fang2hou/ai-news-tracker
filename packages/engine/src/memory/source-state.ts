import type { Clock, Json } from "@tracker/kernel";

import type { SourceState } from "../ports.ts";
import type { Stored } from "../records.ts";

interface Row {
  readonly value: Json;
  readonly version: number;
  readonly expiresAt: number | null;
}

const DEFAULT_LIMIT = 100;

/**
 * Unicode code point order, which is UTF-8 byte order: what a SQL `BINARY` collation and a
 * key-value sort key give. JavaScript's `<` compares UTF-16 code units and would put a character
 * outside the Basic Multilingual Plane before U+E000 to U+FFFF.
 */
export function compareKeys(a: string, b: string): number {
  const left = a[Symbol.iterator]();
  const right = b[Symbol.iterator]();
  for (;;) {
    const x = left.next();
    const y = right.next();
    if (x.done === true || y.done === true) return x.done === y.done ? 0 : x.done === true ? -1 : 1;
    const difference = (x.value.codePointAt(0) ?? 0) - (y.value.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
}

/**
 * The per-source state factory `Platform.state` needs. A row whose `expiresAt` has been reached
 * is treated as missing everywhere: it is not returned, `ifVersion: 0` may create it again, and
 * a put over it starts again at version 1.
 */
export function memorySourceState(clock: Clock): (source: string) => SourceState {
  const sources = new Map<string, Map<string, Map<string, Row>>>();

  const partitionOf = (source: string, partition: string): Map<string, Row> => {
    let partitions = sources.get(source);
    if (partitions === undefined) {
      partitions = new Map();
      sources.set(source, partitions);
    }
    let rows = partitions.get(partition);
    if (rows === undefined) {
      rows = new Map();
      partitions.set(partition, rows);
    }
    return rows;
  };

  const live = (row: Row | undefined): Row | undefined =>
    row !== undefined && (row.expiresAt === null || row.expiresAt > clock.now()) ? row : undefined;

  const stored = (key: string, row: Row): Stored => ({
    key,
    value: structuredClone(row.value),
    version: row.version,
  });

  return (source) => ({
    get(partition, key) {
      const row = live(partitionOf(source, partition).get(key));
      return Promise.resolve(row === undefined ? null : stored(key, row));
    },
    put(partition, key, value, opts) {
      const rows = partitionOf(source, partition);
      const current = live(rows.get(key));
      const version = current?.version ?? 0;
      if (opts?.ifVersion !== undefined && opts.ifVersion !== version) {
        return Promise.resolve(false);
      }
      rows.set(key, {
        value: structuredClone(value),
        version: version + 1,
        expiresAt: opts?.expiresAt ?? null,
      });
      return Promise.resolve(true);
    },
    delete(partition, key) {
      partitionOf(source, partition).delete(key);
      return Promise.resolve();
    },
    list(partition, range = {}) {
      const { from, to, limit = DEFAULT_LIMIT, reverse = false } = range;
      const rows = [...partitionOf(source, partition)]
        .filter(
          ([key, row]) =>
            live(row) !== undefined &&
            (from === undefined || compareKeys(key, from) >= 0) &&
            (to === undefined || compareKeys(key, to) < 0),
        )
        .toSorted(([a], [b]) => (reverse ? compareKeys(b, a) : compareKeys(a, b)))
        .slice(0, limit);
      return Promise.resolve(rows.map(([key, row]) => stored(key, row)));
    },
  });
}
