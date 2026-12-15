import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { Secrets } from "@tracker/engine";
import type { LanguageModel } from "ai";

export type LlmApi = "openai-compatible" | "anthropic";

export interface Connection {
  readonly api: LlmApi;
  readonly baseUrl: string;
  // The name of the secret that holds the key, never the key itself.
  readonly secret: string;
  // Fields added to every request body; the ones the SDK sets for the call itself win.
  readonly body?: Readonly<Record<string, unknown>>;
}

// Known providers. Adding one is one entry here; a deployment can also name its own provider by
// giving the connection fields on the target.
export const PROVIDERS = {
  commandcode: {
    api: "openai-compatible",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    secret: "COMMAND_CODE_API_KEY",
  },
  // Claude models on Command Code are served only on its Anthropic Messages endpoint.
  "commandcode-anthropic": {
    api: "anthropic",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    secret: "COMMAND_CODE_API_KEY",
  },
  openrouter: {
    api: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    secret: "OPENROUTER_API_KEY",
    // Fail on the named model instead of letting OpenRouter route to another one silently.
    body: { provider: { require_parameters: true, allow_fallbacks: false } },
  },
  hyper: {
    api: "openai-compatible",
    baseUrl: "https://hyper.charm.land/v1",
    secret: "HYPER_API_KEY",
  },
} as const satisfies Readonly<Record<string, Connection>>;

export type ProviderName = keyof typeof PROVIDERS;

/** What a provider gets to build its model for one call. */
export interface ProviderContext {
  readonly secrets: Secrets;
  // The platform's guarded egress in the shape the SDK calls, bounded by the time the call has
  // left. Every request a provider makes goes through it.
  readonly fetch: typeof globalThis.fetch;
}

/**
 * Builds the model a target names, for one call. The known providers and the connection fields on
 * a target are implementations of it; a deployment can pass its own to `models()`. Trying targets
 * in order, the deadline and the error classification stay with the client either way.
 */
export interface LlmProvider {
  model(model: string, ctx: ProviderContext): LanguageModel | Promise<LanguageModel>;
}

function languageModel(
  provider: string,
  model: string,
  connection: Connection,
  key: string,
  fetch: typeof globalThis.fetch,
): LanguageModel {
  const { api, baseUrl: baseURL, body } = connection;
  if (api === "anthropic") {
    // Gateways that speak the Messages API expect `Authorization: Bearer`, which `authToken` sends.
    return createAnthropic({ name: provider, baseURL, authToken: key, fetch })(model);
  }
  return createOpenAICompatible({
    name: provider,
    baseURL,
    apiKey: key,
    fetch,
    supportsStructuredOutputs: true,
    ...(body === undefined ? {} : { transformRequestBody: (args) => ({ ...body, ...args }) }),
  })(model);
}

/** The provider behind a connection: its key is read from `secrets` only when a target is tried. */
export function connectionProvider(name: string, connection: Connection): LlmProvider {
  return {
    async model(model, ctx) {
      const key = await ctx.secrets.get(connection.secret);
      return languageModel(name, model, connection, key, ctx.fetch);
    },
  };
}
