import type { SourceState, Stored } from "@tracker/engine";
import type { Json } from "@tracker/kernel";
import { parse } from "@tracker/kernel";
import { z } from "zod";

import { HEAT_LEVELS, RELEVANCE } from "./config.ts";
import type { HnConfig } from "./config.ts";
import type { Sample } from "./scoring.ts";

const HOUR_MS = 3_600_000;

// The partitions of the source's private state. README.md describes each and its bounds.
export const TRACK = "track";
export const PUBLISHED = "published";
export const READING = "reading";
export const URLS = "url";
export const META = "meta";
export const CURSOR_KEY = "cursor";
export const BOARD_KEY = "board";

// Story ids zero-padded to a fixed width sort in numeric order, which the rotation walks.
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
});
export type ReadingRow = z.infer<typeof readingRowSchema>;

export const urlRowSchema = z.strictObject({ id: z.int().positive() });

export const cursorSchema = z.strictObject({
  // The key of the last tracked story the rotation gave a turn to.
  after: z.string().nullable(),
});

export const boardSchema = z.strictObject({
  at: epochMs,
  stories: z.array(
    z.strictObject({
      id: z.int().positive(),
      rank: z.int().positive(),
      title: z.string().min(1),
      url: z.string().nullable(),
      discussionUrl: z.string(),
      points: count,
      comments: count,
      heat: z.number().min(0).max(100),
      level: z.enum(HEAT_LEVELS).nullable(),
      relevance: z.enum(RELEVANCE).nullable(),
      // Whether the story has an entry.
      published: z.boolean(),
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

/** `samples` with `next` appended, cut to the cap and to the retention, oldest first. */
export function keepSamples(samples: readonly Sample[], next: Sample, config: HnConfig): Sample[] {
  const since = next.at - config.sampleRetentionHours * HOUR_MS;
  const kept = [...samples.filter((sample) => sample.at < next.at && sample.at >= since), next];
  return kept.slice(-sampleCap(config));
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
