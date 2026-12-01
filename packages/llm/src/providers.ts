import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export type LlmApi = "openai-compatible" | "anthropic";

export interface Connection {
  readonly api: LlmApi;
  readonly baseUrl: string;
  // The name of the secret that holds the key, never the key itself.
  readonly secret: string;
  // Fields merged into every request body.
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

export function languageModel(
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
    ...(body === undefined ? {} : { transformRequestBody: (args) => ({ ...args, ...body }) }),
  })(model);
}
