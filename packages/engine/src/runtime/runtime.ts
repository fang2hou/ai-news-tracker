import { AppError, isAppError } from "@tracker/kernel";
import type { Json, Logger } from "@tracker/kernel";

import type { Deployment, OutputContext, Route } from "../output.ts";
import type { Platform } from "../platform.ts";
import type { BaseContext, Llm, Source } from "../source.ts";
import type { EngineDigest } from "./digest.ts";
import type { EngineTiming } from "./options.ts";

// Sources as the engine handles them: facts and judgments are stored as JSON.
export type EngineSource = Source<Json, Json>;

/** Everything a handler needs, resolved once when the engine is created. */
export interface Runtime {
  readonly deployment: Deployment;
  readonly platform: Platform;
  readonly timing: EngineTiming;
  readonly log: Logger;
  readonly llm: Llm;
  readonly sources: ReadonlyMap<string, EngineSource>;
  // By route id.
  readonly routes: ReadonlyMap<string, Route>;
  // By digest id.
  readonly digests: ReadonlyMap<string, EngineDigest>;
}

export function now(rt: Runtime): number {
  return rt.platform.clock.now();
}

export function sourceContext(
  rt: Runtime,
  source: EngineSource,
  deadline: number,
  log: Logger,
): BaseContext {
  const { platform } = rt;
  return {
    now: () => platform.clock.now(),
    deadline,
    log,
    locale: rt.deployment.locale,
    state: platform.state(source.id),
    blobs: platform.blobs,
    fetch: platform.fetch,
    secrets: platform.secrets,
    llm: rt.llm,
  };
}

export function outputContext(rt: Runtime, log: Logger): OutputContext {
  const { platform } = rt;
  return {
    now: () => platform.clock.now(),
    locale: rt.deployment.locale,
    fetch: platform.fetch,
    secrets: platform.secrets,
    log,
  };
}

// What a source or an output threw, as an `AppError`: anything else is a bug, so permanent.
export function asAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  const message = error instanceof Error ? error.message : "Unexpected failure";
  return new AppError("internal", message, { cause: error });
}

// An upstream's asked delay is a header or a body field: past an hour it is not believed.
const MAX_RETRY_AFTER_MS = 60 * 60_000;

/**
 * The wait before the next attempt after `attempts` tries: the step for that attempt, or the
 * delay the error asked for (`details.retryAfterMs`) when that is longer, rounded up to whole
 * milliseconds and held to an hour so the time it sets is always storable.
 */
export function retryDelay(steps: readonly number[], attempts: number, error: AppError): number {
  const step = steps[Math.max(0, Math.min(attempts, steps.length) - 1)] ?? 0;
  const asked = error.details?.["retryAfterMs"];
  if (typeof asked !== "number" || !Number.isFinite(asked) || asked <= step) return step;
  return Math.min(Math.ceil(asked), Math.max(step, MAX_RETRY_AFTER_MS));
}
