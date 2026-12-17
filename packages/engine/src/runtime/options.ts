import type { Logger } from "@tracker/kernel";
import { z } from "zod";

import { configValue } from "./config.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

export interface EngineTiming {
  // How long a claimed poll slot is held. A poll whose message was lost runs after it lapses.
  readonly pollLeaseMs: number;
  // How long a reader holds an entry before the tick releases it to another.
  readonly readLeaseMs: number;
  // How long a send may stay unsettled before it is settled `unknown`.
  readonly sendLeaseMs: number;
  // Reads of one revision, counting the ones whose reader died, before it is settled as failed.
  readonly readAttempts: number;
  readonly sendAttempts: number;
  // Due reads the tick releases per source, so one source's re-reads cannot crowd out another's.
  readonly dueReadsPerTick: number;
  // How long a new entry waits for its first read message before the tick releases it.
  readonly firstReadGraceMs: number;
  // The wait after the nth failed attempt is the nth step; the last step repeats.
  readonly readBackoffMs: readonly number[];
  readonly sendBackoffMs: readonly number[];
  // How long a writer holds a digest issue. The writer stops starting work a minute before it
  // ends, to settle in time, so it stays a minute inside a queue consumer's 15-minute wall-clock
  // limit on Cloudflare, for the work before the claim.
  readonly issueLeaseMs: number;
  // Writes of one issue, counting the ones whose writer died, before it is settled as failed.
  readonly issueAttempts: number;
  readonly issueBackoffMs: readonly number[];
}

const BACKOFF = [30 * SECOND, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE];

export const DEFAULT_TIMING: EngineTiming = {
  pollLeaseMs: 5 * MINUTE,
  readLeaseMs: 10 * MINUTE,
  sendLeaseMs: 2 * MINUTE,
  readAttempts: 4,
  sendAttempts: 5,
  dueReadsPerTick: 10,
  firstReadGraceMs: 2 * MINUTE,
  readBackoffMs: BACKOFF,
  sendBackoffMs: BACKOFF,
  issueLeaseMs: 14 * MINUTE,
  issueAttempts: 3,
  issueBackoffMs: [2 * MINUTE, 5 * MINUTE],
};

export interface EngineOptions extends Partial<EngineTiming> {
  // Where the engine, and the model client it builds, log. Defaults to `consoleLogger()`.
  readonly log?: Logger;
}

const positive = z.number().int().positive();
const steps = z.array(z.number().int().nonnegative()).min(1);

const timingSchema = z.object({
  pollLeaseMs: positive,
  readLeaseMs: positive,
  sendLeaseMs: positive,
  readAttempts: positive,
  sendAttempts: positive,
  dueReadsPerTick: positive,
  firstReadGraceMs: z.number().int().nonnegative(),
  readBackoffMs: steps,
  sendBackoffMs: steps,
  issueLeaseMs: positive,
  issueAttempts: positive,
  issueBackoffMs: steps,
}) satisfies z.ZodType<EngineTiming>;

export function engineTiming(options: EngineOptions): EngineTiming {
  return configValue(timingSchema, { ...DEFAULT_TIMING, ...options }, "engine options");
}
