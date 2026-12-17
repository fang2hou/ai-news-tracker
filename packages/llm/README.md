# @tracker/llm

The engine's `Llm` port on the [Vercel AI SDK](https://ai-sdk.dev/docs) (`generateText` with `Output.object`). This is the only package that imports `ai` or `@ai-sdk/*`.

A deployment declares its targets with `models()`, which gives the deployment's `llm`. The engine calls it once with the platform's secrets, guarded fetch and clock and its own logger, because neither the engine nor a platform may import this package. Sources then ask the client for a role:

```ts
llm: models({ deep: [/* targets */], fast: [/* targets */] }),

const { value, model, usage } = await ctx.llm.object({ role: "fast", system, prompt, schema, timeoutMs });
```

`createLlm({ models, providers, secrets, fetch, clock, log })` builds the same client directly.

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

A target may also give `timeoutMs`, a positive whole number of milliseconds, at most 2147483647, for one attempt (see Calls below). A target on an OpenAI-compatible API may also give `body`, fields merged into every request it sends, over the provider's own, but never over what the client builds for the call. A deployment uses it for settings a model needs, such as `body: { reasoning_effort: "high" }` on `deepseek/deepseek-v4.1-flash`, which Command Code takes from the chat request and which keeps DeepSeek reasoning (`off` is a level it accepts). A `body` on an Anthropic Messages target or an injected provider, a `body` that sets `model`, `messages`, `response_format`, `tools`, `tool_choice`, `stream` or `stream_options`, and a `body` with a value that is not plain JSON (`bigint`, function, symbol, `undefined`, non-finite number, class instance, cycle) are `invalid_config`. The reasoning text a model returns (`reasoning_content`) is not read as the answer; the structured output comes from `content`.

Adding a provider is one entry in `src/providers.ts`. A target for a known provider may not override its base URL or secret, so a key always goes to its own host. `models()` and `createLlm` parse the targets and throw `invalid_config` for an empty role, an unknown provider without connection fields, or a non-https base URL, so a bad target fails when the deployment loads.

## Injected providers

A deployment that needs a provider this package does not ship (one that signs requests instead of sending a key, or another SDK adapter) passes it to `models()` and names it in its targets like a known provider:

```ts
import type { LlmProvider } from "@tracker/llm";

const signed: LlmProvider = {
  model: (model, { secrets, fetch }) => createSignedModel({ model, secrets, fetch }),
};

llm: models(
  { deep: [{ provider: "signed", model: "deep-1" }, { provider: "openrouter", model: "deep-2" }], fast },
  { providers: { signed } },
),
```

- `model(model, ctx)` returns an AI SDK `LanguageModel` (re-exported as a type) for one call. `ctx.secrets` is the platform's secrets; `ctx.fetch` is the platform's guarded egress in the shape the SDK calls, already bounded by the time the call has left. It takes a URL with `init`, or a `Request` (as signing code usually builds one), whose method, headers and text body are sent unless `init` overrides them. A provider that sends every request through `ctx.fetch` keeps the egress rules.
- Everything under Calls below applies to an injected provider as it does to a known one: the order, the deadline, the classification, and the logging. An `AppError` it throws keeps its code; an SDK error is classified as in the table; anything else is `internal`.
- An injected name must be a slug and may not be a known provider's name. A target that names an injected provider gives no `api`, `baseUrl` or `secret`.
- The known providers and the connection fields are implementations of the same `LlmProvider`, so the client has one path for every target.

## Calls

- Targets are tried in order. A failure of any kind moves on to the next target; a permanent one (`unauthorized`, `secret_missing`, `invalid_config`, `upstream_rejected`) is logged at error level, a retryable one at warn. When every target fails, the last error is thrown.
- Every target has its own time limit: `timeoutMs` on the target, default 120 s (`DEFAULT_TARGET_TIMEOUT_MS`). An attempt's timer starts before its provider is set up, so reading the key and building the model count against the limit as the request does; the limit is also the guarded fetch's `timeoutMs`, so a slow target that times out never uses up what its fallback needs. A slow reasoning model gets a longer limit, such as 240 s, and its fallback keeps 120 s.
- The request's `timeoutMs` is optional and caps the whole call, as a caller with a lease or deadline passes it (`ctx.deadline - ctx.now()`): it shortens a target's limit to what is left, and no target starts once it is spent. Without it only the per-target limits apply, so the worst case is the sum of the targets' limits, which a deployment keeps inside its read lease.
- A request may name one `target` by its `provider/model` name; the engine does for an operator's re-read that pins a model. That target alone is tried, with its own `body` and time limit, and its failure is the call's failure: there is no fallback. A name the role's chain does not have is `invalid_config` before any request. `pinnableTargets(models)` lists the names every role has, which is what a re-read may pin.
- There is no abort signal: a caller bounds the call with `timeoutMs`.
- An answer whose finish reason is anything but a normal stop (`length`, `content-filter`, `error`, `other`) is `incomplete_response`, whether it parses or not: a length bound or a filter can cut it at a point that is still valid JSON, and when it does not parse the SDK's error keeps the reason. Unparseable output after a normal stop stays `invalid_response`.
- After a normal stop, an answer that parses may still look cut: constrained decoding can close a JSON string at a quote the model meant as text. Quoting `"protocol": "2026-07-28"` inside a code span, DeepSeek and GLM have both written `"` instead of `\"`, and the object was completed for them with a normal stop. A string looks cut when it is prose (it holds a space or CJK text) and its last backtick run that no later run of the same length closes (as CommonMark pairs them; a backslash escapes one, and a last run right after an ASCII character is a closer) is followed by code to the very end: not a space and a word, no CJK text, and no sentence end, closing bracket or closing quote in English, Chinese or Japanese.
- That signal is soft, because a whole sentence that ends by showing a backtick (`` 现在也支持反引号 ` ``) has the same bytes as a cut. An answer that looks cut is never an error: the call goes on to the next target, and the first answer that does not look cut is returned. When none does, because every later target also looks cut, fails in any way, or the caller's cap leaves no time for it, the first answer that looked cut is returned with `suspect: true` and `llm.suspect_kept` is logged. A pinned target returns it the same way. A caller that would rather retry than publish a possible cut, as the weekly report does, treats `suspect` as a failure; readings and the daily brief keep the answer. So a wrong guess costs the extra calls of one chain and then gives the answer `main` gave before, and a cut on one model is replaced by another model's whole answer.
- Known limits of the soft signal: a cut that every model in the chain makes is returned as if whole. A cut that does not end inside a code span passes, and no check can tell it from a short string: in plain prose, in a string where an earlier literal backtick pairs with the cut one, after code that ends in a quote, bracket or terminal mark (`` 使用 `printf '%s' ``, `` 运行 `echo $(date) ``), or before a value in an identifier that holds CJK text. Prose is told from an identifier only by a space or CJK text, so a short CJK label is scanned, and an id that holds a space is too.
- `value` is what the SDK parsed with the zod schema, transforms applied. `model` is `provider/model` of the target that answered. `usage` is that target's token counts, or `null` when the provider reported none.
- SDK retries are off; retries come from the next target and from queue redelivery.
- Every request goes through the injected guarded fetch. Keys come from `secrets` only when a target is tried.
- Logs and thrown errors carry the target, the code and the HTTP status only: never a key, a prompt, or a provider's response text.

| Failure                                                  | Code                   | Kind      |
| -------------------------------------------------------- | ---------------------- | --------- |
| HTTP 401, 403                                            | `unauthorized`         | permanent |
| HTTP 429                                                 | `rate_limited`         | retryable |
| HTTP 408, 504, or a time limit                            | `timeout`              | retryable |
| HTTP 5xx, or no response                                 | `upstream_unavailable` | retryable |
| Other HTTP status                                        | `upstream_rejected`    | permanent |
| Output that is not JSON or does not match the schema     | `invalid_response`     | retryable |
| A finish other than a normal stop                        | `incomplete_response`  | retryable |
| Missing secret, or an error from the guarded fetch       | kept as thrown         |           |
