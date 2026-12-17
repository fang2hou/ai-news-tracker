import { AppError, parse } from "@tracker/kernel";
import { z } from "zod";

import { connectionProvider, PROVIDERS } from "./providers.ts";
import type { Connection, LlmApi, LlmProvider } from "./providers.ts";

/**
 * A model target as a deployment declares it. A known or injected provider needs only `provider`
 * and `model`; any other provider gives all three connection fields.
 */
export interface LlmTarget {
  readonly provider: string;
  readonly model: string;
  readonly api?: LlmApi;
  readonly baseUrl?: string;
  readonly secret?: string;
  // Fields merged into every request body of this target, after the provider's own.
  readonly body?: Readonly<Record<string, unknown>>;
  // How long one attempt on this target may take, in ms, up to 2_147_483_647. Defaults to
  // `DEFAULT_TARGET_TIMEOUT_MS`.
  readonly timeoutMs?: number;
}

// The ordered targets for each role a source can ask for.
export interface RoleTargets {
  readonly deep: readonly LlmTarget[];
  readonly fast: readonly LlmTarget[];
}

export interface ResolvedTarget {
  // `provider/model`, the name results and logs use.
  readonly name: string;
  readonly provider: string;
  readonly model: string;
  readonly implementation: LlmProvider;
  readonly timeoutMs: number;
}

// Providers a deployment passes to `models()`, by the name its targets use.
export type InjectedProviders = Readonly<Record<string, LlmProvider>>;

export const DEFAULT_TARGET_TIMEOUT_MS = 120_000;
// Node's timers fire after 1 ms when given more than a signed 32-bit number of milliseconds.
const MAX_TARGET_TIMEOUT_MS = 2_147_483_647;

const providerName = z.string().regex(/^[a-z0-9][a-z0-9-]*$/u);

// Fields the SDK builds from the call itself; a target body must not replace them.
const RESERVED_BODY_FIELDS = new Set([
  "model",
  "messages",
  "response_format",
  "tools",
  "tool_choice",
  "stream",
  "stream_options",
]);

function isJson(value: unknown, ancestors: readonly object[] = []): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || ancestors.includes(value)) return false;
  // `toJSON` would change what is sent, so it is refused wherever it is found.
  if ("toJSON" in value) return false;
  const path = [...ancestors, value];
  const prototype: unknown = Object.getPrototypeOf(value);
  const keys = Reflect.ownKeys(value);
  const dataProperty = (key: string | symbol): boolean => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && "value" in descriptor;
  };
  // Only enumerable data properties under string keys are what JSON.stringify sends.
  const plain = keys.every(
    (key) =>
      typeof key === "string" &&
      dataProperty(key) &&
      Object.getOwnPropertyDescriptor(value, key)?.enumerable === true,
  );
  if (Array.isArray(value)) {
    // Indices 0..length-1 and `length` only: no holes, extra, hidden or symbol keys.
    if (prototype !== Array.prototype || keys.length !== value.length + 1) return false;
    for (let index = 0; index < value.length; index += 1) {
      if (!dataProperty(String(index))) return false;
    }
    return value.every((item) => isJson(item, path));
  }
  if (!plain || (prototype !== Object.prototype && prototype !== null)) return false;
  return Object.values(value).every((item) => isJson(item, path));
}

// `z.custom` hands over the raw object, so the checks see what the deployment wrote, not a copy.
const bodySchema = z.custom<Readonly<Record<string, unknown>>>(
  (body) =>
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    isJson(body) &&
    !Object.keys(body).some((key) => RESERVED_BODY_FIELDS.has(key)),
  "must be a JSON object that sets no field the client owns",
);

const targetSchema = z
  .object({
    provider: providerName,
    model: z.string().min(1),
    api: z.enum(["openai-compatible", "anthropic"]).optional(),
    baseUrl: z.url({ protocol: /^https$/u }).optional(),
    secret: z.string().min(1).optional(),
    body: bodySchema.optional(),
    timeoutMs: z.number().int().positive().max(MAX_TARGET_TIMEOUT_MS).optional(),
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

function checkInjected(injected: InjectedProviders): void {
  for (const [name, provider] of Object.entries(injected)) {
    if (!providerName.safeParse(name).success) {
      throw new AppError("invalid_config", `Injected provider name ${name} is not a slug`);
    }
    // A known provider's name stays bound to its host and key.
    if (isKnown(name)) {
      throw new AppError("invalid_config", `Injected provider ${name} has a known provider's name`);
    }
    if (typeof provider?.model !== "function") {
      throw new AppError("invalid_config", `Injected provider ${name} has no model function`);
    }
  }
}

function resolve(
  declared: z.infer<typeof targetSchema>,
  injected: InjectedProviders,
): ResolvedTarget {
  const { provider, model, api, baseUrl, secret, body } = declared;
  const timeoutMs = declared.timeoutMs ?? DEFAULT_TARGET_TIMEOUT_MS;
  const name = `${provider}/${model}`;
  const given = [api, baseUrl, secret].filter((field) => field !== undefined).length;
  if (isKnown(provider)) {
    // A known provider's host and key stay paired, so a target cannot send its key elsewhere.
    if (given > 0) {
      throw new AppError("invalid_config", `Model target ${name} overrides a known provider`);
    }
    const known: Connection = PROVIDERS[provider];
    if (body !== undefined && known.api !== "openai-compatible") {
      throw new AppError("invalid_config", `Model target ${name} gives a body to a non-chat API`);
    }
    return {
      name,
      provider,
      model,
      timeoutMs,
      implementation: connectionProvider(
        provider,
        body === undefined ? known : { ...known, body: { ...known.body, ...body } },
      ),
    };
  }
  const implementation = Object.hasOwn(injected, provider) ? injected[provider] : undefined;
  if (implementation !== undefined) {
    if (given > 0 || body !== undefined) {
      throw new AppError(
        "invalid_config",
        `Model target ${name} gives connection fields to an injected provider`,
      );
    }
    return { name, provider, model, implementation, timeoutMs };
  }
  if (api === undefined || baseUrl === undefined || secret === undefined) {
    throw new AppError(
      "invalid_config",
      `Model target ${name} names an unknown provider without api, baseUrl and secret`,
    );
  }
  if (body !== undefined && api !== "openai-compatible") {
    throw new AppError("invalid_config", `Model target ${name} gives a body to a non-chat API`);
  }
  return {
    name,
    provider,
    model,
    timeoutMs,
    implementation: connectionProvider(provider, {
      api,
      baseUrl,
      secret,
      ...(body === undefined ? {} : { body }),
    }),
  };
}

export function resolveModels(
  models: RoleTargets,
  injected: InjectedProviders = {},
): Readonly<Record<Role, readonly ResolvedTarget[]>> {
  checkInjected(injected);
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
  const each = (declared: z.infer<typeof targetSchema>) => resolve(declared, injected);
  return { deep: parsed.deep.map(each), fast: parsed.fast.map(each) };
}

/**
 * The names of the targets a request may pin, `provider/model` as results carry them: those every
 * role's chain has, so a pinned read can make any call its source makes.
 */
export function pinnableTargets(models: RoleTargets): readonly string[] {
  const fast = new Set(targetNames(models.fast));
  return [...new Set(targetNames(models.deep))].filter((name) => fast.has(name));
}

function targetNames(targets: readonly LlmTarget[]): string[] {
  return targets.map((target) => `${target.provider}/${target.model}`);
}
