import assert from "node:assert/strict";
import { test } from "node:test";

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { GuardedFetch, GuardedFetchInit, Llm, LlmDeps, Secrets } from "@tracker/engine";
import { AppError, consoleLogger, createRedactor, isAppError } from "@tracker/kernel";
import { z } from "zod";

import { createLlm, models } from "./client.ts";
import { DEFAULT_TARGET_TIMEOUT_MS, pinnableTargets } from "./targets.ts";
import type { LlmProvider } from "./providers.ts";
import type { LlmTarget, RoleTargets } from "./targets.ts";

const KEYS: Readonly<Record<string, string>> = {
  OPENROUTER_API_KEY: "sk-or-test-key-0001",
  HYPER_API_KEY: "sk-hyper-test-key-0002",
  COMMAND_CODE_API_KEY: "sk-cc-test-key-0003",
  GATEWAY_KEY: "sk-gateway-test-key-0004",
};
const PROMPT = "Summarize this confidential changelog entry";
const SYSTEM = "You are a careful editor";

const secrets: Secrets = {
  get: async (name) => {
    const value = KEYS[name];
    if (value === undefined) throw new AppError("secret_missing", `No secret ${name}`);
    return value;
  },
};

const schema = z.object({ title: z.string(), tier: z.number().int() });

interface Call {
  readonly url: string;
  readonly init: GuardedFetchInit | undefined;
}

type Reply = Response | ((call: Call) => Response);

function chat(
  content: string,
  usage = { prompt_tokens: 120, completion_tokens: 30 },
  finishReason: string | null = "stop",
): Response {
  return Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "m",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finishReason }],
    usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
  });
}

// Error bodies echo the key and the prompt, so the redaction test sees what a careless provider
// could send back.
function failure(status: number, key = KEYS["OPENROUTER_API_KEY"] ?? ""): Response {
  return Response.json(
    { error: { message: `rejected ${key} for "${PROMPT}"`, code: status } },
    { status },
  );
}

function harness(
  replies: readonly Reply[],
  targets: RoleTargets,
  build: (deps: LlmDeps) => Llm = (deps) => createLlm({ ...deps, models: targets }),
) {
  const calls: Call[] = [];
  const lines: string[] = [];
  let now = 1_000_000;
  const clock = { now: () => now };
  const fetch: GuardedFetch = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    const reply = replies[calls.length - 1];
    if (reply === undefined) throw new Error(`unexpected request ${calls.length}`);
    return typeof reply === "function" ? reply(call) : reply;
  };
  const log = consoleLogger({
    level: "debug",
    clock,
    redactor: createRedactor(),
    write: (_level, line) => lines.push(line),
  });
  const llm = build({ secrets, fetch, clock, log });
  return {
    llm,
    calls,
    lines,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const fast: readonly LlmTarget[] = [{ provider: "hyper", model: "fast-1" }];
const deep: readonly LlmTarget[] = [
  { provider: "openrouter", model: "vendor/deep-1" },
  { provider: "hyper", model: "deep-2" },
  {
    provider: "gateway",
    model: "deep-3",
    api: "openai-compatible",
    baseUrl: "https://llm.example.com/v1",
    secret: "GATEWAY_KEY",
  },
];

const ask = { role: "deep", system: SYSTEM, prompt: PROMPT, schema, timeoutMs: 60_000 } as const;

async function rejection(promise: Promise<unknown>): Promise<AppError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  assert.ok(isAppError(error), `expected AppError, got ${String(error)}`);
  return error;
}

function events(lines: readonly string[]): unknown[] {
  return lines.map((line) => {
    const record = JSON.parse(line) as Record<string, unknown>;
    return {
      level: record["level"],
      event: record["event"],
      target: record["target"],
      code: record["code"],
    };
  });
}

test("a structured answer comes back parsed, with its model and usage", async () => {
  const { llm, calls } = harness([chat('{"title":"Release","tier":2}')], { deep, fast });
  const result = await llm.object(ask);
  assert.deepEqual(result, {
    value: { title: "Release", tier: 2 },
    model: "openrouter/vendor/deep-1",
    usage: { inputTokens: 120, outputTokens: 30 },
  });
  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.equal(call?.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(call?.init?.method, "POST");
  assert.equal(call?.init?.headers?.["authorization"], `Bearer ${KEYS["OPENROUTER_API_KEY"]}`);
  assert.ok((call?.init?.timeoutMs ?? 0) <= 60_000);
  assert.equal(call?.init?.redirect, "error");
  const body = JSON.parse(call?.init?.body ?? "{}") as Record<string, unknown>;
  assert.equal(body["model"], "vendor/deep-1");
  assert.deepEqual(body["provider"], { require_parameters: true, allow_fallbacks: false });
  assert.equal((body["response_format"] as { type: string }).type, "json_schema");
});

test("a target's body reaches every request, over its provider's own body", async () => {
  const targets: RoleTargets = {
    deep: [
      {
        provider: "commandcode",
        model: "deepseek/deepseek-v4.1-flash",
        body: { reasoning_effort: "high" },
      },
    ],
    fast,
  };
  const { llm, calls } = harness([chat('{"title":"t","tier":1}')], targets);
  await llm.object(ask);
  const body = JSON.parse(calls[0]?.init?.body ?? "{}") as Record<string, unknown>;
  assert.equal(calls[0]?.url, "https://api.commandcode.ai/provider/v1/chat/completions");
  assert.equal(body["model"], "deepseek/deepseek-v4.1-flash");
  assert.equal(body["reasoning_effort"], "high");
  assert.equal((body["response_format"] as { type: string }).type, "json_schema");

  const merged = harness([chat('{"title":"t","tier":1}')], {
    deep: [{ provider: "openrouter", model: "m", body: { reasoning_effort: "high" } }],
    fast,
  });
  await merged.llm.object(ask);
  const mergedBody = JSON.parse(merged.calls[0]?.init?.body ?? "{}") as Record<string, unknown>;
  assert.equal(mergedBody["reasoning_effort"], "high");
  assert.deepEqual(mergedBody["provider"], { require_parameters: true, allow_fallbacks: false });
});

test("a same-provider chain sends the reasoning field to its first target only", async () => {
  const targets: RoleTargets = {
    deep: [
      {
        provider: "commandcode",
        model: "deepseek/deepseek-v4.1-flash",
        body: { reasoning_effort: "high" },
      },
      { provider: "commandcode", model: "z-ai/glm-5.3-flash" },
    ],
    fast,
  };
  const { llm, calls } = harness([failure(500), chat('{"title":"t","tier":1}')], targets);
  assert.equal((await llm.object(ask)).model, "commandcode/z-ai/glm-5.3-flash");
  const bodies = calls.map(
    (call) => JSON.parse(call.init?.body ?? "{}") as Record<string, unknown>,
  );
  assert.deepEqual(
    bodies.map((body) => [body["model"], body["reasoning_effort"]]),
    [
      ["deepseek/deepseek-v4.1-flash", "high"],
      ["z-ai/glm-5.3-flash", undefined],
    ],
  );
});

test("a target body cannot replace what the client owns, or hold a non-JSON value", () => {
  const circular: Record<string, unknown> = {};
  circular["self"] = circular;
  class Lossy extends Array<number> {
    toJSON(): bigint {
      return 1n;
    }
  }
  const hidden = { a: 1 };
  Object.defineProperty(hidden, "toJSON", { value: () => 1n, enumerable: false });
  const tagged = Object.assign([1], { extra: 2 });
  const secret = Symbol("s");
  const withSymbol = Object.assign([1], { [secret]: 2 });
  const withHidden = [1];
  Object.defineProperty(withHidden, "extra", { value: 2, enumerable: false });
  const accessor = [1];
  Object.defineProperty(accessor, 0, { get: () => 1, enumerable: true });
  const rootHidden = { a: 1 };
  Object.defineProperty(rootHidden, "toJSON", { value: () => 1n, enumerable: false });
  const rootProto = Object.create({ inherited: 1 }) as Record<string, unknown>;
  rootProto["a"] = 1;
  const rootGetter = {
    get a() {
      return 1;
    },
  };
  const bodies: unknown[] = [
    Object.assign([1, , 3], { extra: 2 }), // oxlint-disable-line no-sparse-arrays
    { list: Object.assign([1, , 3], { extra: 2 }) }, // oxlint-disable-line no-sparse-arrays
    { list: withSymbol },
    { list: withHidden },
    { list: accessor },
    rootHidden,
    rootProto,
    rootGetter,
    new Map(),
    [1],
    { nested: { list: Lossy.from([1]) } },
    { hidden },
    { tagged },
    { holes: [1, , 3] }, // oxlint-disable-line no-sparse-arrays
    { model: "other" },
    { messages: [] },
    { response_format: { type: "text" } },
    { stream: true },
    { big: 1n },
    { fn: () => 1 },
    { sym: Symbol("s") },
    { missing: undefined },
    { nan: Number.NaN },
    { date: new Date(0) },
    { nested: [{ big: 1n }] },
    circular,
  ];
  for (const body of bodies) {
    const targets = { deep: [{ provider: "commandcode", model: "m", body }], fast };
    assert.throws(() => harness([], targets as RoleTargets), { code: "invalid_config" });
    assert.throws(() => models(targets as RoleTargets), { code: "invalid_config" });
  }
  const shared = { a: 1 };
  assert.doesNotThrow(() =>
    harness([], {
      deep: [{ provider: "commandcode", model: "m", body: { x: [shared, shared], y: null } }],
      fast,
    }),
  );
});

test("the answer is read from content when the model also returns its reasoning", async () => {
  const targets: RoleTargets = {
    deep: [
      {
        provider: "commandcode",
        model: "deepseek/deepseek-v4.1-flash",
        body: { reasoning_effort: "high" },
      },
    ],
    fast,
  };
  const withReasoning = Response.json({
    id: "chatcmpl-2",
    object: "chat.completion",
    created: 1,
    model: "m",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          reasoning_content: 'Think about {"title":"wrong","tier":9} first.',
          content: '{"title":"Release","tier":2}',
        },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 200, completion_tokens: 900, total_tokens: 1100 },
  });
  const { llm } = harness([withReasoning], targets);
  assert.deepEqual(await llm.object(ask), {
    value: { title: "Release", tier: 2 },
    model: "commandcode/deepseek/deepseek-v4.1-flash",
    usage: { inputTokens: 200, outputTokens: 900 },
  });
});

test("a role uses its own targets", async () => {
  const { llm, calls } = harness([chat('{"title":"t","tier":1}')], { deep, fast });
  const result = await llm.object({ ...ask, role: "fast" });
  assert.equal(result.model, "hyper/fast-1");
  assert.equal(calls[0]?.url, "https://hyper.charm.land/v1/chat/completions");
});

test("a pinned target is tried alone, with its own body and time limit", async () => {
  const targets: RoleTargets = {
    deep: [
      { provider: "commandcode", model: "z-ai/glm-5.3-flash" },
      {
        provider: "commandcode",
        model: "deepseek/deepseek-v4.1-flash",
        body: { reasoning_effort: "high" },
        timeoutMs: 240_000,
      },
    ],
    fast,
  };
  const { llm, calls } = harness([chat('{"title":"t","tier":1}')], targets);
  const result = await llm.object({
    role: "deep",
    system: SYSTEM,
    prompt: PROMPT,
    schema,
    target: "commandcode/deepseek/deepseek-v4.1-flash",
  });
  assert.equal(result.model, "commandcode/deepseek/deepseek-v4.1-flash");
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0]?.init?.body ?? "{}") as Record<string, unknown>;
  assert.equal(body["model"], "deepseek/deepseek-v4.1-flash");
  assert.equal(body["reasoning_effort"], "high");
  assert.ok((calls[0]?.init?.timeoutMs ?? 0) > 120_000);

  const failing = harness([failure(500), chat('{"title":"t","tier":1}')], targets);
  const error = await rejection(
    failing.llm.object({ ...ask, target: "commandcode/z-ai/glm-5.3-flash" }),
  );
  assert.equal(error.code, "upstream_unavailable");
  assert.equal(failing.calls.length, 1, "a pinned target has no fallback");
});

test("a target the role does not have is refused before any call", async () => {
  const { llm, calls } = harness([chat('{"title":"t","tier":1}')], { deep, fast });
  const error = await rejection(llm.object({ ...ask, target: "hyper/fast-1" }));
  assert.equal(error.code, "invalid_config");
  assert.equal(error.kind, "permanent");
  assert.equal(calls.length, 0);
});

test("the pinnable targets are those every role has", () => {
  assert.deepEqual(
    pinnableTargets({
      deep: [
        { provider: "commandcode", model: "z-ai/glm-5.3-flash" },
        { provider: "commandcode", model: "deepseek/deepseek-v4.1-flash" },
        { provider: "openrouter", model: "vendor/deep-only" },
      ],
      fast: [
        { provider: "commandcode", model: "deepseek/deepseek-v4.1-flash" },
        { provider: "commandcode", model: "z-ai/glm-5.3-flash" },
      ],
    }),
    ["commandcode/z-ai/glm-5.3-flash", "commandcode/deepseek/deepseek-v4.1-flash"],
  );
});

test("an answer that fails the schema falls through to the next target", async () => {
  const { llm, calls, lines } = harness(
    [chat('{"title":"t","tier":"high"}'), chat('{"title":"t","tier":3}')],
    { deep, fast },
  );
  const result = await llm.object(ask);
  assert.equal(result.model, "hyper/deep-2");
  assert.deepEqual(result.value, { title: "t", tier: 3 });
  assert.equal(calls.length, 2);
  assert.deepEqual(events(lines), [
    {
      level: "warn",
      event: "llm.target_failed",
      target: "openrouter/vendor/deep-1",
      code: "invalid_response",
    },
  ]);
});

test("an answer cut short by any stop but a normal one falls through to the next target", async () => {
  const usage = { prompt_tokens: 120, completion_tokens: 30 };
  for (const reason of ["length", "content_filter", null]) {
    const { llm, calls, lines } = harness(
      [chat('{"title":"Rel","tier":2}', usage, reason), chat('{"title":"Release","tier":2}')],
      { deep, fast },
    );
    const result = await llm.object(ask);
    assert.equal(result.model, "hyper/deep-2");
    assert.deepEqual(result.value, { title: "Release", tier: 2 });
    assert.equal(calls.length, 2);
    assert.deepEqual(events(lines), [
      {
        level: "warn",
        event: "llm.target_failed",
        target: "openrouter/vendor/deep-1",
        code: "incomplete_response",
      },
    ]);
  }
});

test("a cutoff the SDK cannot parse keeps its finish reason and is an incomplete answer", async () => {
  const usage = { prompt_tokens: 120, completion_tokens: 30 };
  for (const reason of ["length", "content_filter"]) {
    const { llm, calls, lines } = harness(
      [chat('{"title":"Release notes for', usage, reason), chat('{"title":"Release","tier":2}')],
      { deep, fast },
    );
    assert.equal((await llm.object(ask)).model, "hyper/deep-2");
    assert.equal(calls.length, 2);
    assert.equal((events(lines)[0] as { code: string }).code, "incomplete_response");
  }
  const { llm } = harness(
    [
      chat('{"title":"Release notes for', usage, "length"),
      chat('{"title":"Release notes for', usage, "length"),
      chat('{"title":"Release notes for', usage, "length"),
    ],
    { deep, fast },
  );
  const error = await rejection(llm.object(ask));
  assert.equal(error.code, "incomplete_response");
  assert.deepEqual(error.details, { target: "gateway/deep-3", finishReason: "length" });
});

test("unparseable output after a normal stop is still an invalid answer", async () => {
  const { llm, lines } = harness(
    [chat('{"title":"Release notes for'), chat('{"title":"Release","tier":2}')],
    { deep, fast },
  );
  assert.equal((await llm.object(ask)).model, "hyper/deep-2");
  assert.equal((events(lines)[0] as { code: string }).code, "invalid_response");
});

const nested = z.object({
  summary: z.string(),
  points: z.array(z.object({ text: z.string(), implication: z.string().nullable() })),
});

function reading(text: string): string {
  return JSON.stringify({
    summary: "新增 MCP `2026-07-28` 无状态协议支持。",
    points: [{ text, implication: null }],
  });
}

// Pi v0.99.0 fixed completion after a literal backtick: a reading about it is whole.
test("a complete answer with a backtick as content is taken from the first target", async () => {
  const text = "修复在反引号 ` 后无法补全继承路径或使用 @ 补全的问题。";
  const { llm, calls, lines } = harness([chat(reading(text))], { deep, fast });
  const result = await llm.object({ ...ask, schema: nested });
  assert.equal(result.model, "openrouter/vendor/deep-1");
  assert.equal(result.value.points[0]?.text, text);
  assert.equal(calls.length, 1);
  assert.deepEqual(lines, []);
});

test("a malformed id with a stray backtick is left to the caller", async () => {
  const stories = z.object({ stories: z.array(z.object({ id: z.string() })) });
  const answer = JSON.stringify({ stories: [{ id: "4512`" }, { id: "4513" }] });
  const { llm, calls } = harness([chat(answer)], { deep, fast });
  const result = await llm.object({ ...ask, schema: stories });
  assert.deepEqual(result.value.stories, [{ id: "4512`" }, { id: "4513" }]);
  assert.equal(calls.length, 1);
});

// The readings of pi v1.8.0 and oh-my-pi v19.7.1: a normal stop and valid JSON, but the point
// ends where the model wrote a quote inside a code span, and the object was closed after it.
const CUT = "服务器同时支持两个版本时，可在 `mcp.json` 设置 `";
const WHOLE = '可在 `mcp.json` 设置 `"protocol": "2026-07-28"`。';
// Whole, but the same bytes as a cut: the point ends by showing the backtick key.
const SHOWN = "继承路径和 `@` 补全现在也支持反引号 `";

const suspect = (target: string) => ({
  level: "warn",
  event: "llm.target_suspect",
  target,
  code: undefined,
});
const kept = (target: string) => ({
  level: "warn",
  event: "llm.suspect_kept",
  target,
  code: undefined,
});

test("an answer that looks cut inside a code span goes on to the next target's clean one", async () => {
  for (const cut of [CUT, "新增 后台 `task` 调用支持 `wake:"]) {
    const { llm, calls, lines } = harness([chat(reading(cut)), chat(reading(WHOLE))], {
      deep,
      fast,
    });
    const result = await llm.object({ ...ask, schema: nested });
    assert.equal(result.model, "hyper/deep-2");
    assert.equal(result.value.points[0]?.text, WHOLE);
    assert.equal(result.suspect, undefined);
    assert.equal(calls.length, 2);
    assert.deepEqual(events(lines), [suspect("openrouter/vendor/deep-1")]);
  }
});

test("when every target's answer looks cut, the first one is returned with a warning", async () => {
  const { llm, calls, lines } = harness(
    [chat(reading(SHOWN)), chat(reading(CUT)), chat(reading(CUT))],
    { deep, fast },
  );
  const result = await llm.object({ ...ask, schema: nested });
  assert.equal(result.model, "openrouter/vendor/deep-1");
  assert.equal(result.value.points[0]?.text, SHOWN);
  assert.deepEqual(result.usage, { inputTokens: 120, outputTokens: 30 });
  assert.equal(result.suspect, true);
  assert.equal(calls.length, 3);
  assert.deepEqual(events(lines), [
    suspect("openrouter/vendor/deep-1"),
    suspect("hyper/deep-2"),
    suspect("gateway/deep-3"),
    kept("openrouter/vendor/deep-1"),
  ]);
});

test("an answer that looks cut is returned when the targets after it fail", async () => {
  const usage = { prompt_tokens: 120, completion_tokens: 30 };
  const { llm, lines } = harness(
    [chat(reading(SHOWN)), failure(500), chat('{"summary":"a","points":[]', usage, "length")],
    { deep, fast },
  );
  const result = await llm.object({ ...ask, schema: nested });
  assert.equal(result.model, "openrouter/vendor/deep-1");
  assert.equal(result.value.points[0]?.text, SHOWN);
  assert.deepEqual(
    events(lines).map(
      (line) =>
        (line as { event: string; code?: string }).code ?? (line as { event: string }).event,
    ),
    ["llm.target_suspect", "upstream_unavailable", "incomplete_response", "llm.suspect_kept"],
  );
});

test("a pinned target's answer that looks cut is returned with a warning", async () => {
  const { llm, calls, lines } = harness([chat(reading(SHOWN))], { deep, fast });
  const result = await llm.object({ ...ask, schema: nested, target: "hyper/deep-2" });
  assert.equal(result.model, "hyper/deep-2");
  assert.equal(calls.length, 1);
  assert.deepEqual(events(lines), [suspect("hyper/deep-2"), kept("hyper/deep-2")]);
});

test("an answer that looks cut is returned once the caller's cap leaves no time for the next target", async () => {
  const replies: Reply[] = [];
  const h = harness(replies, { deep, fast });
  replies.push(() => {
    h.advance(60_000);
    return chat(reading(SHOWN));
  });
  const result = await h.llm.object({ ...ask, schema: nested });
  assert.equal(result.model, "openrouter/vendor/deep-1");
  assert.equal(h.calls.length, 1);
});

test("when every target stops short, the call fails as a retryable incomplete answer", async () => {
  const usage = { prompt_tokens: 120, completion_tokens: 30 };
  const { llm } = harness(
    [
      chat('{"title":"a","tier":1}', usage, "length"),
      chat('{"title":"a","tier":1}', usage, "content_filter"),
      chat('{"title":"a","tier":1}', usage, "length"),
    ],
    { deep, fast },
  );
  const error = await rejection(llm.object(ask));
  assert.equal(error.code, "incomplete_response");
  assert.equal(error.kind, "retryable");
  assert.deepEqual(error.details, { target: "gateway/deep-3", finishReason: "length" });
});

test("a 429 and a 500 fall through to the next target", async () => {
  const { llm, calls, lines } = harness(
    [failure(429), failure(500), chat('{"title":"t","tier":1}')],
    { deep, fast },
  );
  const result = await llm.object(ask);
  assert.equal(result.model, "gateway/deep-3");
  assert.equal(calls[2]?.url, "https://llm.example.com/v1/chat/completions");
  assert.equal(calls[2]?.init?.headers?.["authorization"], `Bearer ${KEYS["GATEWAY_KEY"]}`);
  assert.deepEqual(
    events(lines).map((line) => (line as { code: string }).code),
    ["rate_limited", "upstream_unavailable"],
  );
});

test("an authentication failure is logged as an error and falls through", async () => {
  const { llm, lines } = harness([failure(401), chat('{"title":"t","tier":1}')], { deep, fast });
  const result = await llm.object(ask);
  assert.equal(result.model, "hyper/deep-2");
  assert.deepEqual(events(lines), [
    {
      level: "error",
      event: "llm.target_failed",
      target: "openrouter/vendor/deep-1",
      code: "unauthorized",
    },
  ]);
});

test("a missing secret is a permanent failure of that target only", async () => {
  const targets: RoleTargets = {
    deep: [
      {
        provider: "other",
        model: "x",
        api: "anthropic",
        baseUrl: "https://a.example.com/v1",
        secret: "NOPE",
      },
      { provider: "hyper", model: "deep-2" },
    ],
    fast,
  };
  const { llm, calls, lines } = harness([chat('{"title":"t","tier":1}')], targets);
  assert.equal((await llm.object(ask)).model, "hyper/deep-2");
  assert.equal(calls.length, 1);
  assert.deepEqual(events(lines), [
    { level: "error", event: "llm.target_failed", target: "other/x", code: "secret_missing" },
  ]);
});

test("when every target fails, the last error is thrown with its kind", async () => {
  const { llm } = harness([failure(401), failure(500), failure(429)], { deep, fast });
  const error = await rejection(llm.object(ask));
  assert.equal(error.code, "rate_limited");
  assert.equal(error.kind, "retryable");
  assert.deepEqual(error.details, { target: "gateway/deep-3", status: 429 });

  const permanent = harness([failure(500), failure(429), failure(403)], { deep, fast });
  const last = await rejection(permanent.llm.object(ask));
  assert.equal(last.code, "unauthorized");
  assert.equal(last.kind, "permanent");
});

test("the deadline covers the whole call and stops further targets", async () => {
  const replies: Reply[] = [];
  const h = harness(replies, { deep, fast });
  replies.push(
    ({ init }) => {
      assert.equal(init?.timeoutMs, 10_000);
      h.advance(7_000);
      return failure(500);
    },
    ({ init }) => {
      assert.equal(init?.timeoutMs, 3_000);
      h.advance(3_000);
      return failure(500);
    },
  );
  const error = await rejection(h.llm.object({ ...ask, timeoutMs: 10_000 }));
  assert.equal(h.calls.length, 2);
  assert.equal(error.code, "timeout");
  assert.equal(error.kind, "retryable");
});

const ok = '{"title":"Release","tier":2}';
const timedOut = (): never => {
  throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
};
const slowThenFast: RoleTargets = {
  deep: [
    { provider: "commandcode", model: "deepseek/slow", timeoutMs: 240_000 },
    { provider: "commandcode", model: "z-ai/fast" },
  ],
  fast,
};
const unbounded = { role: "deep", system: SYSTEM, prompt: PROMPT, schema } as const;

test("a target that times out leaves its fallback a fresh limit of its own", async () => {
  const replies: Reply[] = [];
  const h = harness(replies, slowThenFast);
  replies.push(
    ({ init }) => {
      assert.equal(init?.timeoutMs, 240_000);
      h.advance(240_000);
      return timedOut();
    },
    ({ init }) => {
      assert.equal(init?.timeoutMs, 120_000);
      return chat(ok);
    },
  );
  const result = await h.llm.object(unbounded);
  assert.equal(result.model, "commandcode/z-ai/fast");
  assert.equal(h.calls.length, 2);
  assert.deepEqual(events(h.lines), [
    {
      level: "warn",
      event: "llm.target_failed",
      target: "commandcode/deepseek/slow",
      code: "timeout",
    },
  ]);
});

test("a target without its own limit gets the default one", async () => {
  const { llm, calls } = harness([chat(ok)], { deep, fast });
  await llm.object(unbounded);
  assert.equal(calls[0]?.init?.timeoutMs, DEFAULT_TARGET_TIMEOUT_MS);
  assert.equal(DEFAULT_TARGET_TIMEOUT_MS, 120_000);
});

test("the caller's cap shortens a target's limit and the fallback gets only what is left", async () => {
  const replies: Reply[] = [];
  const h = harness(replies, slowThenFast);
  replies.push(
    ({ init }) => {
      assert.equal(init?.timeoutMs, 240_000);
      h.advance(240_000);
      return failure(500);
    },
    ({ init }) => {
      assert.equal(init?.timeoutMs, 60_000);
      return chat(ok);
    },
  );
  await h.llm.object({ ...unbounded, timeoutMs: 300_000 });
  assert.equal(h.calls.length, 2);

  const short = harness([chat(ok)], slowThenFast);
  await short.llm.object({ ...unbounded, timeoutMs: 90_000 });
  assert.equal(short.calls[0]?.init?.timeoutMs, 90_000);
});

test("once the caller's cap is spent no fallback is tried", async () => {
  const replies: Reply[] = [];
  const h = harness(replies, slowThenFast);
  replies.push(() => {
    h.advance(200_000);
    return timedOut();
  });
  const error = await rejection(h.llm.object({ ...unbounded, timeoutMs: 200_000 }));
  assert.equal(h.calls.length, 1);
  assert.equal(error.code, "timeout");
  assert.equal(error.kind, "retryable");
  assert.equal(error.details?.["last"], "timeout");

  const spent = harness([], slowThenFast);
  const none = await rejection(spent.llm.object({ ...unbounded, timeoutMs: 0 }));
  assert.equal(none.code, "timeout");
  assert.equal(spent.calls.length, 0);
});

test("a target's time limit must be a positive whole number of milliseconds", () => {
  for (const timeoutMs of [0, -1, 1.5, Number.NaN, "120000", 2_147_483_648]) {
    const targets = {
      deep: [{ provider: "hyper", model: "m", timeoutMs }],
      fast,
    } as unknown as RoleTargets;
    assert.throws(
      () => models(targets),
      (error) => isAppError(error) && error.code === "invalid_config",
    );
  }
  assert.doesNotThrow(() =>
    models({ deep: [{ provider: "hyper", model: "m", timeoutMs: 1 }], fast }),
  );
  assert.doesNotThrow(() =>
    models({ deep: [{ provider: "hyper", model: "m", timeoutMs: 2_147_483_647 }], fast }),
  );
});

test("a target's limit also bounds its provider's setup, and the fallback is still tried", async () => {
  const stalled: LlmProvider = { model: () => new Promise(() => undefined) };
  const targets: RoleTargets = {
    deep: [
      { provider: "stalled", model: "slow", timeoutMs: 20 },
      { provider: "hyper", model: "fast-1" },
    ],
    fast,
  };
  const { llm, calls, lines } = harness(
    [chat(ok)],
    targets,
    models(targets, { providers: { stalled } }),
  );
  const started = Date.now();
  const result = await llm.object(unbounded);
  assert.ok(Date.now() - started < 5_000);
  assert.equal(result.model, "hyper/fast-1");
  assert.equal(calls.length, 1);
  assert.deepEqual(events(lines), [
    { level: "warn", event: "llm.target_failed", target: "stalled/slow", code: "timeout" },
  ]);

  const only: RoleTargets = { deep: [{ provider: "stalled", model: "slow" }], fast };
  const capped = harness([], only, models(only, { providers: { stalled } }));
  const error = await rejection(capped.llm.object({ ...unbounded, timeoutMs: 10 }));
  assert.equal(error.code, "timeout");
  assert.equal(capped.calls.length, 0);
});

test("an Anthropic Messages target sends a bearer token and reads a text answer", async () => {
  const targets: RoleTargets = {
    deep: [{ provider: "commandcode-anthropic", model: "claude-sonnet-5-5" }],
    fast,
  };
  const { llm, calls } = harness(
    [
      Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [{ type: "text", text: '{"title":"t","tier":1}' }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 50, output_tokens: 9 },
      }),
    ],
    targets,
  );
  const result = await llm.object(ask);
  assert.deepEqual(result, {
    value: { title: "t", tier: 1 },
    model: "commandcode-anthropic/claude-sonnet-5-5",
    usage: { inputTokens: 50, outputTokens: 9 },
  });
  assert.equal(calls[0]?.url, "https://api.commandcode.ai/provider/v1/messages");
  assert.equal(
    calls[0]?.init?.headers?.["authorization"],
    `Bearer ${KEYS["COMMAND_CODE_API_KEY"]}`,
  );
});

test("neither a key nor the prompt reaches the log or the thrown error", async () => {
  // Each run ends on a different kind of failure, so each one is the error that gets thrown.
  const runs: readonly (readonly Reply[])[] = [
    [failure(401), failure(500, KEYS["HYPER_API_KEY"]), chat('{"title":"t"}')],
    [chat("not json"), failure(429, KEYS["HYPER_API_KEY"]), failure(401, KEYS["GATEWAY_KEY"])],
    [failure(403), chat('{"title":1}'), failure(502, KEYS["GATEWAY_KEY"])],
  ];
  const texts: string[] = [];
  for (const replies of runs) {
    const { llm, lines } = harness(replies, { deep, fast });
    const error = await rejection(llm.object(ask));
    assert.equal(lines.length, 3);
    texts.push(
      ...lines,
      JSON.stringify({
        message: error.message,
        details: error.details,
        cause: String(error.cause),
        stack: error.stack,
      }),
    );
  }
  for (const text of texts) {
    for (const secret of [...Object.values(KEYS), PROMPT, SYSTEM, "confidential"]) {
      assert.ok(!text.includes(secret), `leaked ${secret} in ${text}`);
    }
  }
});

test("a malformed model list fails at construction", () => {
  const cases: unknown[] = [
    { deep: [], fast },
    { deep: [{ provider: "unknown", model: "m" }], fast },
    { deep: [{ provider: "openrouter", model: "m", baseUrl: "https://evil.example.com" }], fast },
    {
      deep: [
        {
          provider: "own",
          model: "m",
          api: "openai-compatible",
          baseUrl: "http://plain.example.com",
          secret: "K",
        },
      ],
      fast,
    },
  ];
  cases.push(
    { deep: [{ provider: "commandcode-anthropic", model: "m", body: { a: 1 } }], fast },
    {
      deep: [
        {
          provider: "own",
          model: "m",
          api: "anthropic",
          baseUrl: "https://llm.example.com/v1",
          secret: "K",
          body: { a: 1 },
        },
      ],
      fast,
    },
  );
  for (const targets of cases) {
    assert.throws(() => harness([], targets as RoleTargets), { code: "invalid_config" });
    assert.throws(() => models(targets as RoleTargets), { code: "invalid_config" });
  }
});

test("a deployment's models() builds the client from the parts the engine passes", async () => {
  const factory = models({
    deep: [
      { provider: "openrouter", model: "vendor/deep-1" },
      {
        provider: "gateway",
        model: "deep-3",
        api: "openai-compatible",
        baseUrl: "https://llm.example.com/v1",
        secret: "GATEWAY_KEY",
      },
    ],
    fast: [{ provider: "hyper", model: "fast-1" }],
  });
  const { llm, calls } = harness(
    [failure(500), chat('{"title":"t","tier":1}')],
    { deep, fast },
    factory,
  );
  assert.equal((await llm.object(ask)).model, "gateway/deep-3");
  assert.deepEqual(
    calls.map((call) => new URL(call.url).host),
    ["openrouter.ai", "llm.example.com"],
  );
});

test("errors from the guarded fetch keep their code, and an SDK timeout is a timeout", async () => {
  const blocked = harness(
    [
      () => {
        throw new AppError("address_blocked", "private address");
      },
    ],
    { deep: [{ provider: "hyper", model: "m" }], fast },
  );
  const error = await rejection(blocked.llm.object(ask));
  assert.equal(error.code, "address_blocked");

  const slow = harness(
    [
      () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      },
    ],
    { deep: [{ provider: "hyper", model: "m" }], fast },
  );
  const timeout = await rejection(slow.llm.object(ask));
  assert.equal(timeout.code, "timeout");
  assert.equal(timeout.kind, "retryable");
});

// A provider that signs its requests instead of sending a stored key, as an injected one may.
function signedProvider(asked: string[]): LlmProvider {
  return {
    model(model, ctx) {
      asked.push(model);
      return createOpenAICompatible({
        name: "signed",
        baseURL: "https://signed.example.com/v1",
        fetch: ctx.fetch,
        headers: { "x-signature": "signed-request" },
        supportsStructuredOutputs: true,
      })(model);
    },
  };
}

test("an injected provider serves its targets through the platform's fetch", async () => {
  const asked: string[] = [];
  const providers = { signed: signedProvider(asked) };
  const targets: RoleTargets = { deep: [{ provider: "signed", model: "deep-s" }], fast };
  const { llm, calls } = harness(
    [chat('{"title":"t","tier":2}')],
    targets,
    models(targets, { providers }),
  );
  const result = await llm.object(ask);
  assert.deepEqual(result, {
    value: { title: "t", tier: 2 },
    model: "signed/deep-s",
    usage: { inputTokens: 120, outputTokens: 30 },
  });
  assert.deepEqual(asked, ["deep-s"]);
  assert.equal(calls[0]?.url, "https://signed.example.com/v1/chat/completions");
  assert.equal(calls[0]?.init?.headers?.["x-signature"], "signed-request");
  assert.equal(calls[0]?.init?.headers?.["authorization"], undefined);
  assert.ok((calls[0]?.init?.timeoutMs ?? 0) <= 60_000);
  assert.equal(calls[0]?.init?.redirect, "error");
});

test("an injected provider's failures are classified and fall through like any target", async () => {
  const providers: Readonly<Record<string, LlmProvider>> = {
    signed: signedProvider([]),
    broken: {
      model() {
        throw new Error("no credentials for confidential-account");
      },
    },
    unset: {
      model() {
        throw new AppError("secret_missing", "No signing key");
      },
    },
  };
  const targets: RoleTargets = {
    deep: [
      { provider: "broken", model: "b" },
      { provider: "unset", model: "u" },
      { provider: "signed", model: "s" },
      { provider: "hyper", model: "deep-2" },
    ],
    fast,
  };
  const { llm, calls, lines } = harness(
    [failure(403), chat('{"title":"t","tier":1}')],
    targets,
    (deps) => createLlm({ ...deps, models: targets, providers }),
  );
  assert.equal((await llm.object(ask)).model, "hyper/deep-2");
  assert.equal(calls.length, 2);
  assert.deepEqual(events(lines), [
    { level: "error", event: "llm.target_failed", target: "broken/b", code: "internal" },
    { level: "error", event: "llm.target_failed", target: "unset/u", code: "secret_missing" },
    { level: "error", event: "llm.target_failed", target: "signed/s", code: "unauthorized" },
  ]);
  for (const line of lines) assert.ok(!line.includes("confidential"), line);
});

test("an injected provider cannot take a known name or connection fields", () => {
  const signed = signedProvider([]);
  const cases: readonly [RoleTargets, Readonly<Record<string, unknown>>][] = [
    [{ deep: [{ provider: "openrouter", model: "m" }], fast }, { openrouter: signed }],
    [{ deep: [{ provider: "signed", model: "m", secret: "GATEWAY_KEY" }], fast }, { signed }],
    [
      {
        deep: [
          {
            provider: "signed",
            model: "m",
            api: "openai-compatible",
            baseUrl: "https://elsewhere.example.com/v1",
            secret: "GATEWAY_KEY",
          },
        ],
        fast,
      },
      { signed },
    ],
    [{ deep: [{ provider: "signed", model: "m" }], fast }, { Signed: signed }],
    [{ deep: [{ provider: "signed", model: "m" }], fast }, { signed: {} }],
  ];
  for (const [targets, providers] of cases) {
    const injected = providers as Readonly<Record<string, LlmProvider>>;
    assert.throws(() => models(targets, { providers: injected }), { code: "invalid_config" });
  }
});

test("an injected provider may fetch a Request it built, and it is sent as built", async () => {
  const providers: Readonly<Record<string, LlmProvider>> = {
    signed: {
      model: (model, ctx) =>
        createOpenAICompatible({
          name: "signed",
          baseURL: "https://signed.example.com/v1",
          // Signing code commonly signs a Request and fetches it, with no init.
          fetch: async (input, init) => {
            const request = new Request(input, init);
            request.headers.set("x-signature", "signed-request");
            return ctx.fetch(request);
          },
          supportsStructuredOutputs: true,
        })(model),
    },
  };
  const targets: RoleTargets = { deep: [{ provider: "signed", model: "deep-s" }], fast };
  const { llm, calls } = harness(
    [chat('{"title":"t","tier":1}')],
    targets,
    models(targets, { providers }),
  );
  assert.equal((await llm.object(ask)).model, "signed/deep-s");
  const call = calls[0];
  assert.equal(call?.url, "https://signed.example.com/v1/chat/completions");
  assert.equal(call?.init?.method, "POST");
  assert.equal(call?.init?.headers?.["x-signature"], "signed-request");
  assert.equal(call?.init?.headers?.["content-type"], "application/json");
  const body = JSON.parse(call?.init?.body ?? "{}") as Record<string, unknown>;
  assert.equal(body["model"], "deep-s");
  assert.equal(call?.init?.redirect, "error");
});
