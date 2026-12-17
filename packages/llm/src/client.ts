import type { Llm, LlmDeps, Usage } from "@tracker/engine";
import { AppError } from "@tracker/kernel";
import { generateText, Output } from "ai";
import type { LanguageModelUsage } from "ai";
import type { z } from "zod";

import { cutInCodeSpan } from "./cut.ts";
import { classify } from "./errors.ts";
import { sdkFetch } from "./fetch.ts";
import { resolveModels } from "./targets.ts";
import type { InjectedProviders, ResolvedTarget, RoleTargets } from "./targets.ts";

export interface LlmOptions extends LlmDeps {
  readonly models: RoleTargets;
  // Providers the targets may name besides the known ones, such as one that signs its requests
  // instead of sending a key.
  readonly providers?: InjectedProviders;
}

// Settles with `promise`, or rejects with the signal's reason as soon as it aborts.
function within<T>(signal: AbortSignal, promise: Promise<T>): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

// Walks arrays and plain objects only: a schema's transform may have made class instances, which
// hold no model text.
function* strings(value: unknown): Generator<string> {
  if (typeof value === "string") {
    yield value;
  } else if (Array.isArray(value)) {
    for (const item of value) yield* strings(item);
  } else if (
    typeof value === "object" &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    for (const item of Object.values(value)) yield* strings(item);
  }
}

function cutShort(output: unknown): boolean {
  for (const text of strings(output)) if (cutInCodeSpan(text)) return true;
  return false;
}

interface Answer<T> {
  readonly value: T;
  readonly model: string;
  readonly usage: Usage | null;
  // A string looks cut inside a code span. The same text can be whole, so this only sends the
  // call on to the next target; it never fails the call.
  readonly suspect: boolean;
}

function usage(reported: LanguageModelUsage): Usage | null {
  const { inputTokens, outputTokens } = reported;
  if (inputTokens === undefined && outputTokens === undefined) return null;
  return { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 };
}

/**
 * Tries the role's targets in order and returns the first answer that parses and looks whole. An
 * answer that parses but looks cut inside a code span sends the call on like a failure; when no
 * later target answers cleanly, the first such answer is returned with a warning. A request that
 * names a `target` tries that one target alone, with its own body and time limit. Every failure moves
 * on to the next target; a permanent one is logged as an error so a broken key or configuration
 * is not hidden behind a working fallback. Each target has its own time limit, so a slow one
 * cannot use up what its fallback needs; the request's `timeoutMs`, when given, is a cap over the
 * whole call that shortens a target's limit and stops the chain once spent.
 */
export function createLlm(options: LlmOptions): Llm {
  const { secrets, clock, log } = options;
  const roles = resolveModels(options.models, options.providers);
  // The SDK would otherwise write its warnings to stderr; they are logged per call below.
  globalThis.AI_SDK_LOG_WARNINGS = false;

  const attempt = async <T>(
    target: ResolvedTarget,
    request: { readonly system: string; readonly prompt: string; readonly schema: z.ZodType<T> },
    budgetMs: number,
  ): Promise<Answer<T>> => {
    // One timer, started before the provider is set up, bounds the whole attempt: reading the
    // key and building the model count against the target's limit like the request itself.
    const signal = AbortSignal.timeout(budgetMs);
    const fetch = sdkFetch(options.fetch, budgetMs);
    const model = await within(
      signal,
      Promise.resolve(target.implementation.model(target.model, { secrets, fetch })),
    );
    const result = await generateText({
      model,
      instructions: request.system,
      prompt: request.prompt,
      output: Output.object({ schema: request.schema }),
      // Retries come from the queue and from the next target; SDK retries would multiply them.
      maxRetries: 0,
      abortSignal: signal,
    });
    const warnings = result.warnings ?? [];
    if (warnings.length > 0) {
      log.warn("llm.warnings", {
        target: target.name,
        warnings: warnings.map((warning) => warning.type),
      });
    }
    // The SDK parses an answer whatever the finish reason; one cut by a length bound or a content
    // filter can still be valid JSON, and is not the whole answer.
    if (result.finishReason !== "stop") {
      throw new AppError("incomplete_response", `${target.name} stopped: ${result.finishReason}`, {
        details: { target: target.name, finishReason: result.finishReason },
      });
    }
    return {
      value: result.output,
      model: target.name,
      usage: usage(result.usage),
      suspect: cutShort(result.output),
    };
  };

  return {
    async object(request) {
      const chain = roles[request.role];
      const targets =
        request.target === undefined
          ? chain
          : chain.filter((target) => target.name === request.target);
      if (targets.length === 0) {
        throw new AppError(
          "invalid_config",
          `The ${request.role} chain has no model target ${request.target ?? ""}`,
          { details: { role: request.role } },
        );
      }
      const deadline = request.timeoutMs === undefined ? Infinity : clock.now() + request.timeoutMs;
      let last: AppError | undefined;
      // The first answer that looked cut, kept in case no later target gives a clean one.
      let held: Answer<z.infer<typeof request.schema>> | undefined;
      const keep = (answer: Answer<z.infer<typeof request.schema>>) => {
        log.warn("llm.suspect_kept", {
          role: request.role,
          target: answer.model,
          signal: "open_code_span",
        });
        return {
          value: answer.value,
          model: answer.model,
          usage: answer.usage,
          suspect: true as const,
        };
      };
      for (const target of targets) {
        const remainingMs = deadline - clock.now();
        if (remainingMs <= 0) {
          if (held !== undefined) return keep(held);
          throw new AppError("timeout", `The ${request.role} model call ran out of time`, {
            details: { role: request.role, ...(last === undefined ? {} : { last: last.code }) },
          });
        }
        try {
          const answer = await attempt(target, request, Math.min(target.timeoutMs, remainingMs));
          if (!answer.suspect)
            return { value: answer.value, model: answer.model, usage: answer.usage };
          log.warn("llm.target_suspect", {
            role: request.role,
            target: target.name,
            signal: "open_code_span",
          });
          held ??= answer;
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
      if (held !== undefined) return keep(held);
      // resolveModels guarantees at least one target per role.
      throw last ?? new AppError("internal", `No ${request.role} model target`);
    },
  };
}

/**
 * A deployment's `llm`: the client for these targets, which the engine builds from the
 * platform's parts. The targets are checked here, so a bad one fails when the deployment loads.
 * `providers` adds the deployment's own providers, which its targets name like a known one.
 */
export function models(
  targets: RoleTargets,
  options: { readonly providers?: InjectedProviders } = {},
): (deps: LlmDeps) => Llm {
  resolveModels(targets, options.providers);
  return (deps) =>
    createLlm({
      ...deps,
      models: targets,
      ...(options.providers === undefined ? {} : { providers: options.providers }),
    });
}
