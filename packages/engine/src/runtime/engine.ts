import { AppError, consoleLogger } from "@tracker/kernel";

import type { ActionContext } from "../action.ts";
import type { Deployment, Route } from "../output.ts";
import type { Platform } from "../platform.ts";
import { jobSchema } from "../records.ts";
import type { Identity, Job } from "../records.ts";
import { routeId } from "../routing.ts";
import type { Llm } from "../source.ts";
import { actionContext } from "./action.ts";
import { deliver } from "./deliver.ts";
import { digestJob } from "./digest.ts";
import type { EngineDigest } from "./digest.ts";
import { engineTiming } from "./options.ts";
import type { EngineOptions } from "./options.ts";
import { poll } from "./poll.ts";
import { read } from "./read.ts";
import { asAppError } from "./runtime.ts";
import type { EngineSource, Runtime } from "./runtime.ts";
import { tick } from "./tick.ts";
import { validateDeployment } from "./validate.ts";

export interface Engine {
  // Called by the platform's scheduler, about once a minute.
  tick(): Promise<void>;
  /**
   * Called by the platform's queue consumer. Resolves once the job is settled in the store,
   * settled as a failure included, so the platform acknowledges the message. Rejects only when
   * the queue should deliver the job again: the store, or the queue, could not be reached.
   */
  handle(job: Job): Promise<void>;
  /**
   * The context one request to an action of `source` runs with, for the site to hand to the
   * action. Throws `not_found` for a source the deployment does not have.
   */
  actionContext(source: string, identity: Identity | null): ActionContext;
}

// The deployment's model client behind the platform's AI pause, which is read on every call.
function pausable(llm: Llm, platform: Platform): Llm {
  return {
    object(request) {
      if (platform.paused.ai) {
        return Promise.reject(
          new AppError("ai_paused", `AI is paused: no ${request.role} model call was made`),
        );
      }
      return llm.object(request);
    },
  };
}

/**
 * The engine over one deployment and one platform. The deployment is checked once here, and
 * anything wrong with it throws `invalid_config` naming the problem.
 */
export function createEngine(
  deployment: Deployment,
  platform: Platform,
  options: EngineOptions = {},
): Engine {
  validateDeployment(deployment);
  const timing = engineTiming(options);
  const log = options.log ?? consoleLogger();
  const llmDeps = {
    secrets: platform.secrets,
    fetch: platform.fetch,
    clock: platform.clock,
    log: log.child({ part: "llm" }),
  };
  const llm = pausable(deployment.llm(llmDeps), platform);
  const rt: Runtime = {
    deployment,
    platform,
    timing,
    log,
    llm,
    sources: new Map<string, EngineSource>(deployment.sources.map((source) => [source.id, source])),
    routes: new Map<string, Route>(deployment.routes.map((route) => [routeId(route), route])),
    digests: new Map<string, EngineDigest>(
      (deployment.digests ?? []).map((digest) => [
        digest.id,
        { digest, llm: digest.llm === undefined ? llm : pausable(digest.llm(llmDeps), platform) },
      ]),
    ),
  };

  const run = (job: Job): Promise<void> => {
    if (job.kind === "poll") return poll(rt, job.source);
    if (job.kind === "read") return read(rt, job.entry);
    if (job.kind === "digest") return digestJob(rt, job.digest, job.period);
    return deliver(rt, job.route);
  };

  return {
    tick: () => tick(rt),
    actionContext: (source, identity) => actionContext(rt, source, identity),
    async handle(job) {
      const parsed = jobSchema.safeParse(job);
      if (!parsed.success) {
        // A message that cannot be read never will be: acknowledge it.
        log.error("engine.job.invalid");
        return;
      }
      try {
        await run(parsed.data);
      } catch (error) {
        const failure = asAppError(error);
        log.error("engine.job.redeliver", {
          job: parsed.data.kind,
          code: failure.code,
          message: failure.message,
        });
        throw error;
      }
    },
  };
}
