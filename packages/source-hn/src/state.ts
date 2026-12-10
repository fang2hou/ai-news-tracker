import { RELEVANCE } from "@tracker/editorial";
import { MAX_PULSE_POINTS } from "@tracker/engine";
import type { Pulse, SourceState, Stored } from "@tracker/engine";
import type { Json } from "@tracker/kernel";
import { parse } from "@tracker/kernel";
import { z } from "zod";

import { HEAT_LEVELS } from "./config.ts";
import type { HnConfig } from "./config.ts";
import { factsSchema } from "./facts.ts";
import { judgmentSchema } from "./judgment.ts";
import type { Sample } from "./scoring.ts";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

// The display history keeps at most one point a slot, over at most the span: 192 points.
export const LINE_SLOT_MS = 15 * MINUTE_MS;
export const LINE_SPAN_MS = 48 * HOUR_MS;
export const LINE_POINTS = LINE_SPAN_MS / LINE_SLOT_MS;

// The partitions of the source's private state. README.md describes each and its bounds.
export const TRACK = "track";
export const PUBLISHED = "published";
export const READING = "reading";
export const URLS = "url";
export const META = "meta";
export const BOARD_KEY = "board";

export function isRecentOffBoard(publishedAt: number, now: number): boolean {
  return now - publishedAt < 5 * 24 * HOUR_MS;
}

// Story ids zero-padded to a fixed width sort in numeric order.
const ID_WIDTH = 12;

export function storyKey(id: number): string {
  return String(id).padStart(ID_WIDTH, "0");
}

export function readingKey(id: number, revision: number): string {
  return `${storyKey(id)}:${String(revision).padStart(6, "0")}`;
}

const count = z.int().nonnegative();
const epochMs = z.int().nonnegative();

// A sample stored as `[at, rank, points, comments]`, rank null off the board.
const sampleTuple = z.tuple([epochMs, z.int().positive().nullable(), count, count]);

const heatValue = z.number().min(0).max(100);

// A point of the display history stored as `[at, heat, points]`. Scoring never reads it.
const linePoint = z.tuple([epochMs, heatValue, count]);
export type LinePoint = z.infer<typeof linePoint>;

const verdictSchema = z.strictObject({
  label: z.enum(RELEVANCE),
  // The title screen named the link the maker's own announcement of a material release.
  nominated: z.boolean(),
  // The hash of the prompt that gave the verdict; another prompt asks again.
  prompt: z.string().min(1),
});
export type StoredVerdict = z.infer<typeof verdictSchema>;

const storyFields = {
  id: z.int().positive(),
  title: z.string().min(1),
  url: z.string().nullable(),
  publishedAt: epochMs,
  samples: z.array(sampleTuple),
  verdict: verdictSchema.nullable(),
  // The display history, oldest first. Its newest heat also ranks the stories followed off the
  // board.
  line: z.array(linePoint).max(LINE_POINTS).default([]),
  // When the story was first seen off the board after being on it; null while it is on the
  // board or has never been on it. Rows stored before the field read as null.
  leftAt: epochMs.nullable().default(null),
};

// A story being watched before it qualifies.
export const trackRowSchema = z.strictObject({
  ...storyFields,
  // Every sample so far was taken below the board, by the product-release scan.
  belowBoard: z.boolean(),
});
export type TrackRow = z.infer<typeof trackRowSchema>;

// A story that qualified and was proposed as an entry. It is still sampled while it is on the
// board, for the board's heat and activity and for the refresh rule.
export const publishedRowSchema = z.strictObject({
  ...storyFields,
  proposedAt: epochMs,
  // The facts the entry carries, as far as this source knows. Null until a poll needs them, and
  // on rows stored before the field.
  facts: factsSchema.nullable().default(null),
  // The hottest the story has run since it was proposed: `facts` with every gate it has opened
  // and the highest level it has reached. It never goes down.
  earned: factsSchema.nullable().default(null),
});
export type PublishedRow = z.infer<typeof publishedRowSchema>;

// What one reading saw and wrote, kept for the refresh that follows it.
export const readingRowSchema = z.strictObject({
  revision: z.int().positive(),
  at: epochMs,
  // The story's comment count when it was read: the baseline the refresh rule measures from.
  comments: count,
  commentIds: z.array(z.int().positive()),
  summary: z.string(),
  points: z.array(z.string()),
  discussion: z.string().nullable(),
  // The rubric the reading gave; null on rows stored before the field.
  rubric: judgmentSchema.nullable().default(null),
});
export type ReadingRow = z.infer<typeof readingRowSchema>;

export const urlRowSchema = z.strictObject({ id: z.int().positive() });

const boardStory = {
  id: z.int().positive(),
  title: z.string().min(1),
  url: z.string().nullable(),
  discussionUrl: z.string(),
  points: count,
  comments: count,
  heat: heatValue,
  level: z.enum(HEAT_LEVELS).nullable(),
  // The heats of the display history, oldest first.
  line: z.array(heatValue).max(LINE_POINTS),
};

export const boardSchema = z.strictObject({
  at: epochMs,
  stories: z.array(
    z.strictObject({
      ...boardStory,
      rank: z.int().positive(),
      relevance: z.enum(RELEVANCE).nullable(),
      // Whether the story has an entry.
      published: z.boolean(),
    }),
  ),
  // Published stories that have left the board, most recently proposed first.
  left: z.array(
    z.strictObject({
      ...boardStory,
      publishedAt: epochMs.exactOptional(),
      proposedAt: epochMs,
      leftAt: epochMs.nullable().default(null),
    }),
  ),
});
export type Board = z.infer<typeof boardSchema>;

export function toSamples(
  tuples: readonly (readonly [number, number | null, number, number])[],
): Sample[] {
  return tuples.map(([at, rank, points, comments]) => ({ at, rank, points, comments }));
}

export function toTuple(sample: Sample): [number, number | null, number, number] {
  return [sample.at, sample.rank, sample.points, sample.comments];
}

/**
 * How many samples a story keeps: three scoring windows at the poll cadence, or three times the
 * velocity floor when polls are sparser, plus the longest gate history. That is what the score of
 * the newest sample and of the one before it reads, with a sample to spare, so older ones change
 * nothing.
 */
export function sampleCap(config: HnConfig): number {
  const { burst, sustained } = config.gates;
  const floor = Math.max(3, burst.consecutiveSamples);
  const perWindow = Math.ceil(config.windowMinutes / config.pollEveryMinutes);
  return (
    3 * Math.max(perWindow, floor) +
    Math.max(sustained.consecutiveSamples, burst.consecutiveSamples) +
    1
  );
}

/**
 * The display history with `point` added. The point replaces one in its own 15-minute slot, and
 * the history keeps only points within 48 hours of it, so it never holds more than
 * `LINE_POINTS`.
 */
export function extendLine(line: readonly LinePoint[], point: LinePoint): LinePoint[] {
  const [at] = point;
  const slot = Math.floor(at / LINE_SLOT_MS);
  const kept = line.filter(
    ([when]) => when > at - LINE_SPAN_MS && Math.floor(when / LINE_SLOT_MS) < slot,
  );
  return [...kept, point].slice(-LINE_POINTS);
}

/**
 * An entry's pulse from a display history: at most `MAX_PULSE_POINTS` heats picked evenly from
 * oldest to newest, always keeping the newest, observed when the newest was. Null for an empty
 * history.
 */
export function pulseOf(line: readonly LinePoint[]): Pulse | null {
  const newest = line.at(-1);
  if (newest === undefined) return null;
  const last = line.length - 1;
  const kept = Math.min(line.length, MAX_PULSE_POINTS);
  const values = Array.from({ length: kept }, (_, i) => {
    const index = kept === 1 ? last : Math.round((i * last) / (kept - 1));
    return line[index]?.[1] ?? newest[1];
  });
  return { values, at: newest[0] };
}

/** The heat of the newest point of a display history, 0 when it has none. */
export function lastHeat(row: { readonly line: readonly LinePoint[] }): number {
  return row.line.at(-1)?.[1] ?? 0;
}

/** `samples` with `next` appended, cut to the cap and to the retention, oldest first. */
export function keepSamples(samples: readonly Sample[], next: Sample, config: HnConfig): Sample[] {
  const since = next.at - config.sampleRetentionHours * HOUR_MS;
  const kept = [...samples.filter((sample) => sample.at < next.at && sample.at >= since), next];
  return kept.slice(-sampleCap(config));
}

/** The newest reading of a story, or null when it has none. */
export async function latestReading(state: SourceState, id: number): Promise<ReadingRow | null> {
  const prefix = storyKey(id);
  const [stored] = await state.list(READING, {
    from: `${prefix}:`,
    to: `${prefix};`,
    reverse: true,
    limit: 1,
  });
  return stored === undefined ? null : readRow(readingRowSchema, stored, "hn reading row").value;
}

export interface Row<T> {
  readonly value: T;
  readonly version: number;
}

export function readRow<T>(schema: z.ZodType<T>, stored: Stored, what: string): Row<T> {
  return { value: parse(schema, stored.value, what), version: stored.version };
}

export async function getRow<T>(
  state: SourceState,
  partition: string,
  key: string,
  schema: z.ZodType<T>,
): Promise<Row<T> | null> {
  const stored = await state.get(partition, key);
  return stored === null ? null : readRow(schema, stored, `hn ${partition} row`);
}

/** A conditional write: false when another poll changed the row since it was read. */
export function putRow(
  state: SourceState,
  partition: string,
  key: string,
  value: Json,
  version: number,
  expiresAt: number,
): Promise<boolean> {
  return state.put(partition, key, value, { ifVersion: version, expiresAt });
}
