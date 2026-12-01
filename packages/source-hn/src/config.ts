import { iconPathSchema } from "@tracker/engine";
import { AppError, isAppError, parse } from "@tracker/kernel";
import { z } from "zod";

import { PAGE_SIZE } from "./bulk.ts";

export const RELEVANCE = ["core", "adjacent", "unrelated"] as const;
export type Relevance = (typeof RELEVANCE)[number];

export const HEAT_LEVELS = ["H1", "H2", "H3"] as const;
export type HeatLevel = (typeof HEAT_LEVELS)[number];

const positiveInt = z.int().positive();
const count = z.int().nonnegative();
const unit = z.number().min(0).max(1);
const heatValue = z.number().min(0).max(100);

const heatWeightsSchema = z
  .strictObject({
    vp: unit.default(0.35),
    vc: unit.default(0.25),
    climb: unit.default(0.15),
    acc: unit.default(0.15),
    points: unit.default(0.1),
  })
  .refine(
    (weights) =>
      Math.abs(weights.vp + weights.vc + weights.climb + weights.acc + weights.points - 1) < 1e-9,
    { error: "heat weights must sum to 1" },
  );

// The scan asks the search API for every story at these floors at once.
const productReleasesSchema = z.strictObject({
  minPoints: positiveInt.default(40),
  minComments: positiveInt.default(10),
  maxAgeHours: positiveInt.default(12),
});

const configSchema = z.strictObject({
  // The icon shown beside the source's entries: a path on the reader site, such as
  // `/assets/icons/ycombinator.svg`. Unset shows the generic tile.
  icon: iconPathSchema.nullable().default(null),
  pollEveryMinutes: z.int().min(1).max(60).default(5),
  // The board: how many of the front page's stories are ranked and sampled every poll.
  top: z.int().min(1).max(100).default(30),
  // How many stories that left the board are still followed, at most one search API page.
  followLimit: z.int().min(0).max(PAGE_SIZE).default(100),
  // Read the board, the followed stories and the scan from the search API, falling back to the
  // official API per story. `false` reads the board from the official API alone.
  bulk: z
    .union([
      z.literal(false),
      z.strictObject({
        // A board story whose search data is older than this is read from the official API.
        maxStaleMinutes: z.int().min(1).max(240).default(20),
      }),
    ])
    .prefault({}),
  fetchConcurrency: z.int().min(1).max(20).default(6),
  // The span velocities are measured over.
  windowMinutes: positiveInt.default(30),
  // How long a sample is kept at most. Fewer are kept when a story is sampled often: see
  // `sampleCap`.
  sampleRetentionHours: positiveInt.default(72),
  activity: z
    .strictObject({
      baselineVpPerHour: z.number().positive().default(24),
      minFactor: z.number().positive().default(0.5),
      maxFactor: z.number().positive().default(1.5),
      minSamples: positiveInt.default(10),
    })
    .refine((activity) => activity.minFactor <= activity.maxFactor, {
      error: "activity factors must be ascending",
    })
    .prefault({}),
  heatWeights: heatWeightsSchema.prefault({}),
  heatLevels: z
    .strictObject({
      h1: heatValue.default(60),
      h2: heatValue.default(80),
      h3: heatValue.default(92),
    })
    .refine((levels) => levels.h1 <= levels.h2 && levels.h2 <= levels.h3, {
      error: "heat levels must be ascending",
    })
    .prefault({}),
  gates: z
    .strictObject({
      burst: z
        .strictObject({
          consecutiveSamples: positiveInt.default(2),
          heat: heatValue.default(60),
          singleSampleHeat: heatValue.default(80),
          minPoints: count.default(90),
          maxAgeHours: positiveInt.default(24),
        })
        .prefault({}),
      discussion: z
        .strictObject({
          vcPercentile: unit.default(0.8),
          minComments: count.default(90),
        })
        .prefault({}),
      sustained: z
        .strictObject({
          consecutiveSamples: positiveInt.default(6),
          maxRank: positiveInt.default(10),
          minPoints: count.default(225),
          maxAgeHours: positiveInt.default(24),
        })
        .prefault({}),
    })
    .prefault({}),
  reference: z
    .strictObject({
      vpPerHour: z.number().positive().default(60),
      vcPerHour: z.number().positive().default(40),
      climbPerWindow: z.number().positive().default(10),
      accPerHour: z.number().positive().default(40),
      points: z.number().positive().default(300),
    })
    .prefault({}),
  relevance: z
    .strictObject({
      coreWeight: z.number().min(1).max(3).default(1.25),
      unrelatedWeight: z.number().positive().max(1).default(0.6),
      maxBatch: z.int().min(1).max(100).default(10),
      timeoutMs: positiveInt.default(60_000),
      // While on, an `unrelated` story never passes a gate however hot it runs, and an unjudged
      // one waits for its verdict.
      blockUnrelated: z.boolean().default(true),
    })
    .prefault({}),
  // `false` turns the scan below the board, and the gate it feeds, off.
  productReleases: z.union([z.literal(false), productReleasesSchema]).prefault({}),
  refresh: z
    .strictObject({
      minNewComments: count.default(20),
      maxAgeHours: positiveInt.default(24),
      intervalMinutes: positiveInt.default(180),
    })
    .prefault({}),
  push: z
    .strictObject({
      minImportance: z.int().min(1).max(5).default(2),
      borderlineImportance: z.int().min(1).max(5).default(3),
      borderlineMinHeatLevel: z.enum(HEAT_LEVELS).default("H1"),
    })
    .prefault({}),
  read: z
    .strictObject({
      // Characters of evidence one reading sends, the linked piece taking at most three
      // quarters of them.
      evidenceChars: z.int().min(1000).max(200_000).default(36_000),
      maxComments: z.int().min(0).max(50).default(16),
      // Item requests one reading may spend on the comment tree.
      commentRequests: z.int().min(0).max(200).default(60),
      pageBytes: positiveInt.max(8 * 1024 * 1024).default(1024 * 1024),
      pageTimeoutMs: positiveInt.max(60_000).default(10_000),
    })
    .prefault({}),
  // What the readers follow. Both prompts name them, so changing either asks every model
  // question again.
  profile: z
    .strictObject({
      topics: z
        .array(z.string().trim().min(1).max(200))
        .min(1)
        .max(20)
        .default(["AI engineering", "coding agents", "model releases", "developer tools"]),
      products: z
        .array(z.string().trim().min(1).max(100))
        .max(20)
        .default(["Codex", "Claude", "GLM", "Antigravity"]),
    })
    .prefault({}),
});

export type HnOptions = z.input<typeof configSchema>;
export type HnConfig = z.output<typeof configSchema>;
export type ProductReleaseGate = z.output<typeof productReleasesSchema>;
export type BulkOptions = Exclude<HnConfig["bulk"], false>;

export function parseConfig(options: HnOptions): HnConfig {
  try {
    return parse(configSchema, options, "hn source configuration");
  } catch (error) {
    if (!isAppError(error)) throw error;
    throw new AppError("invalid_config", error.message, {
      cause: error,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
  }
}
