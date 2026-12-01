import type { ModelTarget } from "@tracker/engine";
import { AppError, parse } from "@tracker/kernel";
import { z } from "zod";

import { PROVIDERS } from "./providers.ts";
import type { Connection, LlmApi } from "./providers.ts";

/**
 * A model target as a deployment declares it. A known provider needs only `provider` and
 * `model`; any other provider gives all three connection fields.
 */
export interface LlmTarget extends ModelTarget {
  readonly api?: LlmApi;
  readonly baseUrl?: string;
  readonly secret?: string;
}

/**
 * Declares a target with connection fields inside a deployment's `models`, where an inline
 * literal would be checked against the engine's narrower `ModelTarget`.
 */
export function target(value: LlmTarget): LlmTarget {
  return value;
}

export interface ResolvedTarget {
  // `provider/model`, the name results and logs use.
  readonly name: string;
  readonly provider: string;
  readonly model: string;
  readonly connection: Connection;
}

const targetSchema = z
  .object({
    provider: z.string().regex(/^[a-z0-9][a-z0-9-]*$/u),
    model: z.string().min(1),
    api: z.enum(["openai-compatible", "anthropic"]).optional(),
    baseUrl: z.url({ protocol: /^https$/u }).optional(),
    secret: z.string().min(1).optional(),
  })
  .strict();

const modelsSchema = z.object({
  deep: z.array(targetSchema).min(1),
  fast: z.array(targetSchema).min(1),
});

export type Role = "deep" | "fast";

function isKnown(provider: string): provider is keyof typeof PROVIDERS {
  return Object.hasOwn(PROVIDERS, provider);
}

function resolve(declared: z.infer<typeof targetSchema>): ResolvedTarget {
  const { provider, model, api, baseUrl, secret } = declared;
  const name = `${provider}/${model}`;
  const given = [api, baseUrl, secret].filter((field) => field !== undefined).length;
  if (isKnown(provider)) {
    // A known provider's host and key stay paired, so a target cannot send its key elsewhere.
    if (given > 0) {
      throw new AppError("invalid_config", `Model target ${name} overrides a known provider`);
    }
    return { name, provider, model, connection: PROVIDERS[provider] };
  }
  if (api === undefined || baseUrl === undefined || secret === undefined) {
    throw new AppError(
      "invalid_config",
      `Model target ${name} names an unknown provider without api, baseUrl and secret`,
    );
  }
  return { name, provider, model, connection: { api, baseUrl, secret } };
}

export function resolveModels(models: {
  readonly deep: readonly ModelTarget[];
  readonly fast: readonly ModelTarget[];
}): Readonly<Record<Role, readonly ResolvedTarget[]>> {
  let parsed: z.infer<typeof modelsSchema>;
  try {
    parsed = parse(modelsSchema, models, "model targets");
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    throw new AppError(
      "invalid_config",
      error.message,
      error.details === undefined ? {} : { details: error.details },
    );
  }
  return { deep: parsed.deep.map(resolve), fast: parsed.fast.map(resolve) };
}
