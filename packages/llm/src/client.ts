import type { Llm, LlmDeps, Usage } from "@tracker/engine";
import { AppError } from "@tracker/kernel";
import { generateText, Output } from "ai";
import type { LanguageModelUsage } from "ai";
import type { z } from "zod";

import { classify } from "./errors.ts";
import { sdkFetch } from "./fetch.ts";
import { languageModel } from "./providers.ts";
import { resolveModels } from "./targets.ts";
import type { ResolvedTarget, RoleTargets } from "./targets.ts";

export const DEFAULT_TIMEOUT_MS = 120_000;

export interface LlmOptions extends LlmDeps {
  readonly models: RoleTargets;
}

function usage(reported: LanguageModelUsage): Usage | null {
  const { inputTokens, outputTokens } = reported;
  if (inputTokens === undefined && outputTokens === undefined) return null;
  return { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 };
}

/**
 * Tries the role's targets in order and returns the first answer that parses. Every failure moves
 * on to the next target; a permanent one is logged as an error so a broken key or configuration
 * is not hidden behind a working fallback. `timeoutMs` bounds the whole call, not each target.
 */
export function createLlm(options: LlmOptions): Llm {
  const { secrets, clock, log } = options;
  const roles = resolveModels(options.models);
  // The SDK would otherwise write its warnings to stderr; they are logged per call below.
  globalThis.AI_SDK_LOG_WARNINGS = false;

  const attempt = async <T>(
    target: ResolvedTarget,
    request: { readonly system: string; readonly prompt: string; readonly schema: z.ZodType<T> },
    remainingMs: number,
  ): Promise<{ readonly value: T; readonly model: string; readonly usage: Usage | null }> => {
    const key = await secrets.get(target.connection.secret);
    const fetch = sdkFetch(options.fetch, remainingMs);
    const result = await generateText({
      model: languageModel(target.provider, target.model, target.connection, key, fetch),
      instructions: request.system,
      prompt: request.prompt,
      output: Output.object({ schema: request.schema }),
      // Retries come from the queue and from the next target; SDK retries would multiply them.
      maxRetries: 0,
      timeout: remainingMs,
    });
    const warnings = result.warnings ?? [];
    if (warnings.length > 0) {
      log.warn("llm.warnings", {
        target: target.name,
        warnings: warnings.map((warning) => warning.type),
      });
    }
    return { value: result.output, model: target.name, usage: usage(result.usage) };
  };

  return {
    async object(request) {
      const targets = roles[request.role];
      const deadline = clock.now() + (request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      let last: AppError | undefined;
      for (const target of targets) {
        const remainingMs = deadline - clock.now();
        if (remainingMs <= 0) {
          throw new AppError("timeout", `The ${request.role} model call ran out of time`, {
            details: { role: request.role, ...(last === undefined ? {} : { last: last.code }) },
          });
        }
        try {
          return await attempt(target, request, remainingMs);
        } catch (error) {
          last = classify(error, target.name);
          const fields = {
            role: request.role,
            target: target.name,
            code: last.code,
            status: last.details?.["status"],
          };
          if (last.kind === "permanent") log.error("llm.target_failed", fields);
          else log.warn("llm.target_failed", fields);
        }
      }
      // resolveModels guarantees at least one target per role.
      throw last ?? new AppError("internal", `No ${request.role} model target`);
    },
  };
}

/**
 * A deployment's `llm`: the client for these targets, which the engine builds from the
 * platform's parts. The targets are checked here, so a bad one fails when the deployment loads.
 */
export function models(targets: RoleTargets): (deps: LlmDeps) => Llm {
  resolveModels(targets);
  return (deps) => createLlm({ ...deps, models: targets });
}
