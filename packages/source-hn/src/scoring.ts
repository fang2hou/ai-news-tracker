import type { Relevance } from "@tracker/editorial";

import type { HeatLevel, HnConfig, ProductReleaseGate } from "./config.ts";

const HOUR_MS = 3_600_000;

export type Gate = "G1" | "G2" | "G3";

// The parts of the configuration the score reads. Activity scaling and relevance weighting
// return a copy with their adjustments applied.
export type Scoring = Pick<
  HnConfig,
  "windowMinutes" | "activity" | "heatWeights" | "heatLevels" | "gates" | "reference" | "relevance"
>;

// One observation of a story: its rank on the board (null off the board), points and comments.
export interface Sample {
  readonly at: number;
  readonly rank: number | null;
  readonly points: number;
  readonly comments: number;
}

// Velocities are per hour over the scoring window; `climb` is ranks gained over it.
export interface Features {
  readonly vp: number;
  readonly vc: number;
  readonly acc: number;
  readonly climb: number;
  readonly points: number;
  readonly comments: number;
  readonly rank: number | null;
  readonly ageH: number;
}

// Each feature scaled into 0..1 against the reference rate.
export interface Percentiles {
  readonly vp: number;
  readonly vc: number;
  readonly climb: number;
  readonly acc: number;
  readonly points: number;
}

const clampUnit = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * The nearest-rank P75 of the measured `vp` of the stories on the board, over the baseline,
 * clamped. Below `minSamples` stories the board is too thin to judge, and the factor is 1.
 */
export function activityFactor(vps: readonly number[], activity: Scoring["activity"]): number {
  if (vps.length < activity.minSamples) return 1;
  const sorted = vps.toSorted((left, right) => left - right);
  const p75 = sorted[Math.floor(0.75 * (sorted.length - 1))] ?? activity.baselineVpPerHour;
  return Math.max(
    activity.minFactor,
    Math.min(activity.maxFactor, p75 / activity.baselineVpPerHour),
  );
}

function scaleFloor(base: number, factor: number): number {
  return base === 0 ? 0 : Math.max(1, Math.round(base * factor));
}

/** Rates and volume floors scaled by the board's activity; shapes and thresholds unchanged. */
export function scaleByActivity(scoring: Scoring, factor: number): Scoring {
  const { reference, gates } = scoring;
  return {
    ...scoring,
    reference: {
      vpPerHour: reference.vpPerHour * factor,
      vcPerHour: reference.vcPerHour * factor,
      climbPerWindow: reference.climbPerWindow,
      accPerHour: reference.accPerHour * factor,
      points: reference.points * factor,
    },
    gates: {
      burst: { ...gates.burst, minPoints: scaleFloor(gates.burst.minPoints, factor) },
      discussion: {
        ...gates.discussion,
        minComments: scaleFloor(gates.discussion.minComments, factor),
      },
      sustained: { ...gates.sustained, minPoints: scaleFloor(gates.sustained.minPoints, factor) },
    },
  };
}

export function normalize(features: Features, reference: Scoring["reference"]): Percentiles {
  return {
    vp: clampUnit(features.vp / reference.vpPerHour),
    vc: clampUnit(features.vc / reference.vcPerHour),
    climb: clampUnit(features.climb / reference.climbPerWindow),
    acc: clampUnit(features.acc / reference.accPerHour),
    points: clampUnit(features.points / reference.points),
  };
}

export function relevanceWeight(relevance: Relevance | null, config: Scoring["relevance"]): number {
  if (relevance === "core") return config.coreWeight;
  if (relevance === "unrelated") return config.unrelatedWeight;
  return 1;
}

// A heavier story clears the volume floors sooner and a lighter one later; heat thresholds stay
// fixed because the heat itself carries the weight.
function weighByRelevance(scoring: Scoring, weight: number): Scoring {
  const { gates } = scoring;
  return {
    ...scoring,
    gates: {
      burst: { ...gates.burst, minPoints: scaleFloor(gates.burst.minPoints, 1 / weight) },
      discussion: {
        ...gates.discussion,
        minComments: scaleFloor(gates.discussion.minComments, 1 / weight),
      },
      sustained: {
        ...gates.sustained,
        minPoints: scaleFloor(gates.sustained.minPoints, 1 / weight),
      },
    },
  };
}

/** The weighted heat, 0 to 100: the normalized features by their weights, times the relevance weight. */
export function heatOf(features: Features, scoring: Scoring, weight: number): number {
  const distribution = normalize(features, scoring.reference);
  const weights = scoring.heatWeights;
  const weighted =
    distribution.vp * weights.vp +
    distribution.vc * weights.vc +
    distribution.climb * weights.climb +
    distribution.acc * weights.acc +
    distribution.points * weights.points;
  return Math.max(0, Math.min(100, weighted * 100 * weight));
}

/** The lowest heat at `level`. */
export function levelFloor(level: HeatLevel, levels: Scoring["heatLevels"]): number {
  if (level === "H3") return levels.h3;
  if (level === "H2") return levels.h2;
  return levels.h1;
}

/**
 * The heat a sample needs to count towards the burst gate's run: the gate's own heat, and a
 * heat level besides.
 */
export function burstFloor(scoring: Pick<Scoring, "heatLevels" | "gates">): number {
  return Math.max(scoring.heatLevels.h1, scoring.gates.burst.heat);
}

export function heatLevel(heat: number, levels: Scoring["heatLevels"]): HeatLevel | null {
  if (heat >= levels.h3) return "H3";
  if (heat >= levels.h2) return "H2";
  if (heat >= levels.h1) return "H1";
  return null;
}

/**
 * Where the scoring window of the sample at `index` starts: the first sample inside the window,
 * but never fewer than `floor` samples back, so a story sampled sparsely still measures a
 * velocity over several samples. `first` is where the previous sample's window started.
 */
export function windowStart(
  samples: readonly Sample[],
  index: number,
  windowMs: number,
  floor: number,
  first = 0,
): number {
  const current = samples[index];
  if (current === undefined) return first;
  const cutoff = current.at - windowMs;
  let start = first;
  while (start <= index - floor && (samples[start]?.at ?? Infinity) < cutoff) start++;
  return start;
}

/**
 * The features of every sample of one story, oldest first. Each sample after the first measures
 * its velocities over the window behind it, so the first has none; acceleration is the change in
 * `vp` since the earliest measured velocity in the window.
 */
export function featureSeries(
  samples: readonly Sample[],
  publishedAt: number,
  scoring: Scoring,
): Features[] {
  const series: Features[] = [];
  const fewest = Math.max(3, scoring.gates.burst.consecutiveSamples);
  const windowMs = scoring.windowMinutes * 60_000;
  let first = 0;
  for (let index = 0; index < samples.length; index++) {
    const current = samples[index];
    if (current === undefined) break;
    first = windowStart(samples, index, windowMs, fewest, first);
    const initial = samples[first] ?? current;
    const elapsedMs = current.at - initial.at;
    const vp = elapsedMs === 0 ? 0 : ((current.points - initial.points) * HOUR_MS) / elapsedMs;
    const vc = elapsedMs === 0 ? 0 : ((current.comments - initial.comments) * HOUR_MS) / elapsedMs;
    const baselineIndex = Math.max(first, 1);
    const baseline = series[baselineIndex];
    const baselineSample = samples[baselineIndex];
    const acc =
      baseline !== undefined && baselineSample !== undefined
        ? (vp - baseline.vp) / ((current.at - baselineSample.at) / HOUR_MS)
        : 0;
    series.push({
      vp,
      vc,
      acc,
      climb: initial.rank === null || current.rank === null ? 0 : initial.rank - current.rank,
      points: current.points,
      comments: current.comments,
      rank: current.rank,
      ageH: Math.max(0, (current.at - publishedAt) / HOUR_MS),
    });
  }
  return series;
}

export interface GateHistory {
  // Heats of earlier samples, oldest first, at the same activity and relevance weight.
  readonly heat: readonly number[];
  readonly ranks: readonly (number | null)[];
}

function consecutiveAtLeast(values: readonly number[], threshold: number): number {
  let run = 0;
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    if (value === undefined || value < threshold) break;
    run += 1;
  }
  return run;
}

function computeGates(
  features: Features,
  history: GateHistory,
  scoring: Scoring,
  heat: number,
  level: HeatLevel | null,
  percentiles: Percentiles,
): Gate[] {
  const gates: Gate[] = [];
  const { burst, discussion, sustained } = scoring.gates;
  const burstHeats = [...history.heat, heat];
  if (
    features.ageH <= burst.maxAgeHours &&
    features.points >= burst.minPoints &&
    (heat >= burst.singleSampleHeat ||
      (level !== null && consecutiveAtLeast(burstHeats, burst.heat) >= burst.consecutiveSamples))
  ) {
    gates.push("G1");
  }
  if (percentiles.vc >= discussion.vcPercentile && features.comments >= discussion.minComments) {
    gates.push("G2");
  }
  const ranks = [...history.ranks, features.rank];
  let onTop = 0;
  for (let index = ranks.length - 1; index >= 0; index -= 1) {
    const rank = ranks[index];
    if (rank === undefined || rank === null || rank > sustained.maxRank) break;
    onTop += 1;
  }
  if (
    onTop >= sustained.consecutiveSamples &&
    features.points >= sustained.minPoints &&
    features.ageH <= sustained.maxAgeHours
  ) {
    gates.push("G3");
  }
  return gates;
}

export interface ProductRelease {
  // The title screen named the story the maker's own announcement of a material AI release.
  readonly nominated: boolean;
  // The story was only ever seen below the board, by the scan.
  readonly probeOnly: boolean;
}

export interface ScoreInput {
  readonly features: Features;
  readonly history: GateHistory;
  // Already scaled by activity; the score weighs it by relevance.
  readonly scoring: Scoring;
  readonly relevance: Relevance | null;
  readonly productRelease: ProductRelease | null;
  readonly productGate: ProductReleaseGate | false;
}

export interface Score {
  // Weighted by relevance: the activity heat times the relevance weight, capped at 100.
  readonly heat: number;
  readonly level: HeatLevel | null;
  readonly percentiles: Percentiles;
  readonly gates: readonly Gate[];
  // The product-release gate passed: a core story the title screen nominated, fresh and
  // discussed enough by that gate's own floors.
  readonly productQualified: boolean;
}

/**
 * The heat, level and gates of one sample. While `blockUnrelated` is on, an `unrelated` or
 * unjudged story has no gates: its heat still runs, weighted, so it stays visible, but it never
 * qualifies, and an unjudged story waits for its verdict. A story seen only below the board has
 * no ordinary gates and can qualify only through the product-release gate.
 */
export function scoreStory(input: ScoreInput): Score {
  const weight = relevanceWeight(input.relevance, input.scoring.relevance);
  const scoring = weighByRelevance(input.scoring, weight);
  const percentiles = normalize(input.features, scoring.reference);
  const heat = heatOf(input.features, scoring, weight);
  const level = heatLevel(heat, scoring.heatLevels);
  const gate = input.productGate;
  const product = input.productRelease;
  const productQualified =
    gate !== false &&
    input.relevance === "core" &&
    product?.nominated === true &&
    input.features.ageH <= gate.maxAgeHours &&
    input.features.points >= gate.minPoints &&
    input.features.comments >= gate.minComments;
  const blocked =
    product?.probeOnly === true ||
    (input.scoring.relevance.blockUnrelated &&
      (input.relevance === "unrelated" || input.relevance === null));
  return {
    heat,
    level,
    percentiles,
    gates: blocked
      ? []
      : computeGates(input.features, input.history, scoring, heat, level, percentiles),
    productQualified,
  };
}

export interface Sampled {
  // The features of the newest sample.
  readonly sample: Features;
  // Whether it measured a velocity: only a story's first sample has none.
  readonly hasVelocity: boolean;
  // The features of the samples before it that the gates read, oldest first.
  readonly history: readonly Features[];
}

/**
 * The features of a story's sample taken at `sampledAt`, and of the samples before it. The series
 * starts three scoring windows back, or at the oldest sample kept when that span holds too few
 * samples to measure the gates' history over whole windows. Undefined when the newest sample is
 * not from `sampledAt`.
 */
export function sampledFeatures(
  samples: readonly Sample[],
  publishedAt: number,
  sampledAt: number,
  scoring: Scoring,
): Sampled | undefined {
  const { burst, sustained } = scoring.gates;
  const windowMs = scoring.windowMinutes * 60_000;
  const velocityFloor = Math.max(3, burst.consecutiveSamples);
  const windowSince = Math.max(0, sampledAt - windowMs * 3);
  let recent = samples.filter((sample) => sample.at >= windowSince);
  const baselineIndex = windowStart(
    recent,
    recent.length - burst.consecutiveSamples,
    windowMs,
    velocityFloor,
  );
  const baseline = recent[baselineIndex];
  if (
    recent.length < sustained.consecutiveSamples ||
    baselineIndex < velocityFloor - 1 ||
    (baseline !== undefined && baseline.at - windowMs < windowSince)
  ) {
    recent = [...samples];
  }
  const eligible = recent.filter((sample) => sample.at <= sampledAt);
  const series = featureSeries(eligible, publishedAt, scoring);
  const sample = series.at(-1);
  if (sample === undefined || eligible.at(-1)?.at !== sampledAt) return undefined;
  return {
    sample,
    hasVelocity: series.length > 1,
    history: series.slice(-Math.max(sustained.consecutiveSamples, burst.consecutiveSamples), -1),
  };
}
