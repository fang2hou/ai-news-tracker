# @tracker/llm

The engine's `Llm` port on the [Vercel AI SDK](https://ai-sdk.dev/docs) (`generateText` with `Output.object`). This is the only package that imports `ai` or `@ai-sdk/*`.

A deployment declares its targets with `models()`, which gives the deployment's `llm`. The engine calls it once with the platform's secrets, guarded fetch and clock and its own logger, because neither the engine nor a platform may import this package. Sources then ask the client for a role:

```ts
llm: models({ deep: [/* targets */], fast: [/* targets */] }),

const { value, model, usage } = await ctx.llm.object({ role: "fast", system, prompt, schema, timeoutMs });
```

`createLlm({ models, secrets, fetch, clock, log })` builds the same client directly.

## Targets

A deployment maps each role to an ordered list of targets. A known provider needs only `provider` and `model`; any other provider gives `api`, `baseUrl` (https) and `secret` (the name of the secret that holds its key). Model ids are configuration, never constants here.

```ts
llm: models({
  deep: [
    { provider: "openrouter", model: "deepseek/deepseek-v4" },
    { provider: "commandcode-anthropic", model: "claude-sonnet-5-5" },
  ],
  fast: [
    { provider: "hyper", model: "deepseek-v4.1-flash" },
    {
      provider: "my-gateway",
      model: "small-1",
      api: "openai-compatible",
      baseUrl: "https://llm.example.com/v1",
      secret: "MY_GATEWAY_KEY",
    },
  ],
}),
```

| Provider                | API                         | Base URL                                 | Secret                 |
| ----------------------- | --------------------------- | ---------------------------------------- | ---------------------- |
| `commandcode`           | OpenAI Chat Completions     | `https://api.commandcode.ai/provider/v1` | `COMMAND_CODE_API_KEY` |
| `commandcode-anthropic` | Anthropic Messages (Bearer) | `https://api.commandcode.ai/provider/v1` | `COMMAND_CODE_API_KEY` |
| `openrouter`            | OpenAI Chat Completions     | `https://openrouter.ai/api/v1`           | `OPENROUTER_API_KEY`   |
| `hyper`                 | OpenAI Chat Completions     | `https://hyper.charm.land/v1`            | `HYPER_API_KEY`        |

Adding a provider is one entry in `src/providers.ts`. A target for a known provider may not override its base URL or secret, so a key always goes to its own host. `models()` and `createLlm` parse the targets and throw `invalid_config` for an empty role, an unknown provider without connection fields, or a non-https base URL, so a bad target fails when the deployment loads.

## Calls

- Targets are tried in order. A failure of any kind moves on to the next target; a permanent one (`unauthorized`, `secret_missing`, `invalid_config`, `upstream_rejected`) is logged at error level, a retryable one at warn. When every target fails, the last error is thrown.
- `timeoutMs` (default 120 s) bounds the whole call. Each target gets what is left, both as the SDK timeout and as the guarded fetch's `timeoutMs`; no target starts after the deadline.
- `value` is what the SDK parsed with the zod schema, transforms applied. `model` is `provider/model` of the target that answered. `usage` is that target's token counts, or `null` when the provider reported none.
- SDK retries are off; retries come from the next target and from queue redelivery.
- Every request goes through the injected guarded fetch. Keys come from `secrets` only when a target is tried.
- Logs and thrown errors carry the target, the code and the HTTP status only: never a key, a prompt, or a provider's response text.

| Failure                                                  | Code                   | Kind      |
| -------------------------------------------------------- | ---------------------- | --------- |
| HTTP 401, 403                                            | `unauthorized`         | permanent |
| HTTP 429                                                 | `rate_limited`         | retryable |
| HTTP 408, 504, or the deadline                           | `timeout`              | retryable |
| HTTP 5xx, or no response                                 | `upstream_unavailable` | retryable |
| Other HTTP status                                        | `upstream_rejected`    | permanent |
| Output that is not JSON or does not match the schema     | `invalid_response`     | retryable |
| Missing secret, or an error from the guarded fetch       | kept as thrown         |           |
