import assert from "node:assert/strict";
import { test } from "node:test";

import { createEngine } from "@tracker/engine";
import type { ActionContext, Deployment, Identity, Platform } from "@tracker/engine";
import {
  manualClock,
  memoryBlobs,
  memoryQueue,
  memorySecrets,
  memorySourceState,
  memoryStore,
} from "@tracker/engine/memory";
import { TEST_EPOCH, fakeFetch, recordingLogger, scriptedLlm } from "@tracker/engine/testing";
import { pack } from "@tracker/locale";

import { submissions } from "../index.ts";
import type { SubmissionsOptions } from "../config.ts";
import { parseConfig } from "../config.ts";
import type { Facts } from "../facts.ts";
import { mcpAction } from "./mcp.ts";

const ORIGIN = "https://news.example.com";
const ENDPOINT = `${ORIGIN}/s/submissions/mcp`;
const TOKEN = "mcp-token-0123456789";
const SATO: Identity = { id: "id-sato-0001", name: "佐藤" };
const TOKEN_DEPLOYMENT: SubmissionsOptions = {
  access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE", mcpTokenSecret: "SUBMISSIONS_MCP_TOKEN" },
};
const PAGE = "https://blog.example.com/posts/agents";
const MODERN = "2026-07-28";

const judged = {
  headline: "新しいキーボードを買った話",
  summary: "キーボードを買った感想。",
  points: [{ text: "打鍵感が良い。", implication: null }],
  rubric: {
    fit: { score: 1, why: "AI 開発の話題ではありません" },
    impact: { score: 0, why: "仕事の進め方は変わりません" },
    substance: { score: 1, why: "個人の感想が中心です" },
    evidence: { score: 2, why: "実体験にもとづいています" },
  },
};

function setup(
  options: SubmissionsOptions = TOKEN_DEPLOYMENT,
  secrets: Readonly<Record<string, string>> = { SUBMISSIONS_MCP_TOKEN: TOKEN },
  siteOrigin = ORIGIN,
) {
  const clock = manualClock(TEST_EPOCH);
  const llm = scriptedLlm();
  const fetch = fakeFetch();
  const log = recordingLogger();
  const platform: Platform = {
    store: memoryStore(),
    state: memorySourceState(clock),
    blobs: memoryBlobs(),
    queue: memoryQueue(clock),
    secrets: memorySecrets(secrets),
    fetch,
    clock,
    paused: { ai: false, notifications: false },
  };
  const deployment: Deployment = {
    locale: pack("ja"),
    siteOrigin,
    timeZone: "Asia/Tokyo",
    llm: () => llm,
    sources: [submissions(options)],
    outputs: {},
    routes: [],
  };
  const engine = createEngine(deployment, platform, { log });
  const action = mcpAction(parseConfig(options));
  const queue = platform.queue as ReturnType<typeof memoryQueue>;
  return {
    llm,
    fetch,
    log,
    clock,
    async call(
      body: unknown,
      headers: Record<string, string> = {},
      identity: Identity | null = null,
      method = "POST",
    ): Promise<{ status: number; body: Record<string, unknown> | null; headers: Headers }> {
      const ctx = engine.actionContext("submissions", identity);
      const request = new Request(ENDPOINT, {
        method,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          ...headers,
        },
        ...(method === "POST"
          ? { body: typeof body === "string" ? body : JSON.stringify(body) }
          : {}),
      });
      // The engine hands every action JSON facts; this source's schema shaped them on the way in.
      const response = await action.handle(ctx as unknown as ActionContext<Facts>, request);
      const text = await response.text();
      return {
        status: response.status,
        body: text === "" ? null : (JSON.parse(text) as Record<string, unknown>),
        headers: response.headers,
      };
    },
    async drain(): Promise<void> {
      for (const job of queue.takeDue(clock.now() + 3_600_000)) await engine.handle(job);
    },
  };
}

const rpc = (method: string, params?: Record<string, unknown>, id: number | string = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  ...(params === undefined ? {} : { params }),
});

const meta = (version = MODERN) => ({
  "io.modelcontextprotocol/protocolVersion": version,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
});

const modernHeaders = (method: string, name?: string, version = MODERN) => ({
  "mcp-protocol-version": version,
  "mcp-method": method,
  ...(name === undefined ? {} : { "mcp-name": name }),
});

async function modernCall(
  run: ReturnType<typeof setup>,
  tool: string,
  args: Record<string, unknown>,
  identity: Identity | null = null,
) {
  return run.call(
    rpc("tools/call", { name: tool, arguments: args, _meta: meta() }),
    modernHeaders("tools/call", tool),
    identity,
  );
}

const result = (answer: { body: Record<string, unknown> | null }) =>
  answer.body?.["result"] as Record<string, unknown>;
const errorCode = (answer: { body: Record<string, unknown> | null }): number | undefined =>
  (answer.body?.["error"] as { code: number } | undefined)?.code;
const structured = (answer: { body: Record<string, unknown> | null }) =>
  result(answer)["structuredContent"] as Record<string, unknown>;

test("only a caller with the bearer token, or an identity on an identity deployment, gets in", async () => {
  const run = setup();
  for (const authorization of ["", "Bearer wrong-token", `Basic ${TOKEN}`, TOKEN]) {
    const denied = await run.call(rpc("ping"), { authorization });
    assert.equal(denied.status, 401, authorization);
    assert.equal(denied.headers.get("www-authenticate"), "Bearer");
  }
  assert.equal((await run.call(rpc("ping"))).status, 200);

  const unset = setup(TOKEN_DEPLOYMENT, {});
  assert.equal((await unset.call(rpc("ping"))).status, 401);
  assert.ok(unset.log.records.some((record) => record.event === "submissions.mcp_token_missing"));

  const identity = setup({ access: "identity" });
  assert.equal((await identity.call(rpc("ping"), { authorization: "" })).status, 401);
  assert.equal((await identity.call(rpc("ping"), { authorization: "" }, SATO)).status, 200);
});

test("a passphrase deployment without a token has no endpoint; an identity deployment always has one", () => {
  assert.equal(
    submissions({ access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" } }).actions?.["mcp"],
    undefined,
  );
  assert.ok(submissions(TOKEN_DEPLOYMENT).actions?.["mcp"] !== undefined);
  assert.ok(submissions({ access: "identity" }).actions?.["mcp"] !== undefined);
});

test("a 2025 client opens with initialize, and is answered in its own shapes", async () => {
  const run = setup();
  const init = await run.call(
    rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "c", version: "1" },
    }),
  );
  assert.equal(init.status, 200);
  assert.deepEqual(
    { ...result(init), instructions: typeof result(init)["instructions"] },
    {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "ai-news-tracker", version: "1.0.0" },
      instructions: "string",
    },
  );
  const future = await run.call(
    rpc("initialize", { protocolVersion: "2099-01-01", capabilities: {} }),
  );
  assert.equal(result(future)["protocolVersion"], "2025-11-25");

  const initialized = await run.call({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(initialized.status, 202);
  assert.equal(initialized.body, null);
  const header = { "mcp-protocol-version": "2025-11-25" };
  assert.deepEqual(result(await run.call(rpc("ping"), header)), {});
  const tools = result(await run.call(rpc("tools/list"), header));
  assert.deepEqual(
    (tools["tools"] as { name: string }[]).map((tool) => tool.name),
    ["submit_item", "list_submissions", "get_submission"],
  );
  assert.ok(!("resultType" in tools) && !("ttlMs" in tools));

  const submitted = await run.call(
    rpc("tools/call", { name: "submit_item", arguments: { url: PAGE } }),
    header,
  );
  assert.ok(!("resultType" in result(submitted)));
  assert.deepEqual(structured(submitted), {
    url: PAGE,
    created: true,
    status: "pending",
    page: `${ORIGIN}/s/submissions/?url=${encodeURIComponent(PAGE)}`,
  });
  assert.deepEqual((result(submitted)["content"] as unknown[])[0], {
    type: "text",
    text: JSON.stringify(structured(submitted)),
  });
  const unknown = await run.call(rpc("resources/list"), header);
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body?.["error"], { code: -32601, message: "Method not found" });
  const unsupported = await run.call(rpc("tools/list"), { "mcp-protocol-version": "2024-01-01" });
  assert.equal(unsupported.status, 400);
});

test("a 2026-07-28 request carries its version and method in the body and in headers, which must agree", async () => {
  const run = setup();
  const discover = await run.call(
    rpc("server/discover", { _meta: meta() }),
    modernHeaders("server/discover"),
  );
  assert.equal(discover.status, 200);
  const found = result(discover);
  assert.equal(found["resultType"], "complete");
  assert.deepEqual(found["supportedVersions"], [
    "2026-07-28",
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
  ]);
  assert.deepEqual(found["capabilities"], { tools: {} });
  assert.equal(found["ttlMs"], 300_000);
  assert.equal(found["cacheScope"], "private");
  assert.deepEqual(found["_meta"], {
    "io.modelcontextprotocol/serverInfo": { name: "ai-news-tracker", version: "1.0.0" },
  });
  assert.match(String(found["instructions"]), /submit_item/u);

  const list = result(
    await run.call(rpc("tools/list", { _meta: meta() }), modernHeaders("tools/list")),
  );
  assert.equal(list["resultType"], "complete");
  assert.equal(list["cacheScope"], "private");
  for (const tool of list["tools"] as Record<string, unknown>[]) {
    assert.equal((tool["inputSchema"] as Record<string, unknown>)["type"], "object");
    assert.equal(typeof tool["description"], "string");
  }

  const called = await modernCall(run, "submit_item", { url: PAGE });
  assert.equal(result(called)["resultType"], "complete");
  assert.equal(structured(called)["created"], true);

  const cases: readonly [
    string,
    Record<string, unknown>,
    Record<string, string>,
    number,
    number,
  ][] = [
    [
      "version header differs",
      rpc("tools/list", { _meta: meta() }),
      modernHeaders("tools/list", undefined, "2025-11-25"),
      400,
      -32020,
    ],
    [
      "version header missing",
      rpc("tools/list", { _meta: meta() }),
      { "mcp-method": "tools/list" },
      400,
      -32020,
    ],
    [
      "method header differs",
      rpc("tools/list", { _meta: meta() }),
      modernHeaders("server/discover"),
      400,
      -32020,
    ],
    [
      "method header missing",
      rpc("tools/list", { _meta: meta() }),
      { "mcp-protocol-version": MODERN },
      400,
      -32020,
    ],
    [
      "tool header differs",
      rpc("tools/call", { name: "submit_item", arguments: { url: PAGE }, _meta: meta() }),
      modernHeaders("tools/call", "get_submission"),
      400,
      -32020,
    ],
    [
      "no client capabilities",
      rpc("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN } }),
      modernHeaders("tools/list"),
      400,
      -32602,
    ],
    [
      "a method this server lacks",
      rpc("resources/list", { _meta: meta() }),
      modernHeaders("resources/list"),
      404,
      -32601,
    ],
    [
      "ping, removed in this revision",
      rpc("ping", { _meta: meta() }),
      modernHeaders("ping"),
      404,
      -32601,
    ],
  ];
  for (const [name, body, headers, status, code] of cases) {
    const answer = await run.call(body, headers);
    assert.equal(answer.status, status, name);
    assert.equal(errorCode(answer), code, name);
  }
  const unsupported = await run.call(
    rpc("tools/list", { _meta: meta("2099-01-01") }),
    modernHeaders("tools/list", undefined, "2099-01-01"),
  );
  assert.equal(unsupported.status, 400);
  assert.deepEqual(unsupported.body?.["error"], {
    code: -32022,
    message: "Unsupported protocol version",
    data: {
      supported: ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"],
      requested: "2099-01-01",
    },
  });
  const encoded = await run.call(
    rpc("tools/call", { name: "get_submission", arguments: { url: PAGE }, _meta: meta() }),
    modernHeaders("tools/call", `=?base64?${btoa("get_submission")}?=`),
  );
  assert.equal(encoded.status, 200);
});

test("malformed messages are refused, and replies and notifications are taken without an answer", async () => {
  const run = setup();
  const cases: readonly [unknown, number, number][] = [
    ["{not json", 400, -32700],
    [[rpc("ping"), rpc("ping", undefined, 2)], 400, -32600],
    [{ jsonrpc: "1.0", id: 1, method: "ping" }, 400, -32600],
    [{ jsonrpc: "2.0", id: 1 }, 400, -32600],
    [{ jsonrpc: "2.0", id: { nested: true }, method: "ping" }, 400, -32600],
  ];
  for (const [body, status, code] of cases) {
    const answer = await run.call(body);
    assert.equal(answer.status, status, JSON.stringify(body));
    assert.equal(errorCode(answer), code);
  }
  assert.equal((await run.call({ jsonrpc: "2.0", id: 9, result: {} })).status, 202);
  assert.equal(
    (await run.call({ jsonrpc: "2.0", method: "notifications/cancelled", params: {} })).status,
    202,
  );
  const unknownTool = await run.call(
    rpc("tools/call", { name: "delete_everything", arguments: {} }),
  );
  assert.deepEqual(unknownTool.body?.["error"], {
    code: -32602,
    message: "Unknown tool: delete_everything",
  });
  const badArguments = await run.call(
    rpc("tools/call", { name: "get_submission", arguments: "x" }),
  );
  assert.equal(errorCode(badArguments), -32602);
  const deleted = await run.call(null, {}, null, "DELETE");
  assert.equal(deleted.status, 405);
  assert.equal(deleted.headers.get("allow"), "POST");
});

test("the tools submit a link, report how it was judged, list the newest, and let an identity publish it anyway", async () => {
  const run = setup({ access: "identity" });
  run.fetch.on(PAGE, {
    headers: { "content-type": "text/html" },
    body: "<article><p>Bought a keyboard.</p></article>",
  });

  const invalid = await modernCall(run, "submit_item", { url: "http://localhost/x" }, SATO);
  assert.equal(result(invalid)["isError"], true);
  assert.match(
    ((result(invalid)["content"] as { text: string }[])[0] ?? { text: "" }).text,
    /public http or https/u,
  );
  const long = await modernCall(run, "submit_item", { url: PAGE, note: "あ".repeat(4001) }, SATO);
  assert.equal(result(long)["isError"], true);

  const first = structured(
    await modernCall(run, "submit_item", { url: `${PAGE}?utm_source=mcp`, note: "感想です" }, SATO),
  );
  assert.deepEqual([first["url"], first["created"], first["status"]], [PAGE, true, "pending"]);
  const pending = structured(await modernCall(run, "get_submission", { url: PAGE }, SATO));
  assert.deepEqual(
    [pending["status"], pending["rubric"], pending["reason"], pending["submitter"]],
    ["pending", null, null, "佐藤"],
  );

  run.llm.answer("deep", judged);
  await run.drain();
  const declined = structured(await modernCall(run, "get_submission", { url: PAGE }, SATO));
  assert.equal(declined["status"], "declined");
  assert.equal(declined["title"], "新しいキーボードを買った話");
  assert.equal(declined["reason"], "impact");
  assert.equal(declined["importance"], 1);
  assert.equal(declined["minImportance"], 3);
  assert.deepEqual(declined["rubric"], judged.rubric);
  assert.equal(declined["entryUrl"], null);

  const again = structured(await modernCall(run, "submit_item", { url: PAGE }, SATO));
  assert.equal(again["created"], false);
  const other: Identity = { id: "suzuki", name: "鈴木" };
  run.clock.advance(60_000);
  await modernCall(run, "submit_item", { url: "https://other.example.com/a" }, other);
  const mine = structured(await modernCall(run, "list_submissions", {}, SATO));
  assert.deepEqual(
    (mine["submissions"] as { url: string }[]).map((one) => one.url),
    [PAGE],
  );
  const theirs = structured(await modernCall(run, "list_submissions", { limit: 5 }, other));
  assert.deepEqual(
    (theirs["submissions"] as { url: string }[]).map((one) => one.url),
    ["https://other.example.com/a"],
  );
  const badLimit = await modernCall(run, "list_submissions", { limit: 0 }, SATO);
  assert.equal(result(badLimit)["isError"], true);
  const missing = await modernCall(
    run,
    "get_submission",
    { url: "https://nobody.example.com/" },
    SATO,
  );
  assert.equal(result(missing)["isError"], true);

  const forced = structured(await modernCall(run, "force_publish", { url: PAGE }, SATO));
  assert.equal(forced["status"], "published");
  assert.equal(forced["reason"], "promoted");
  assert.match(String(forced["entryUrl"]), /^https:\/\/news\.example\.com\/e\/[0-9a-f]{64}$/u);
  const notYet = await modernCall(
    run,
    "force_publish",
    { url: "https://other.example.com/a" },
    SATO,
  );
  assert.equal(result(notYet)["isError"], true);
});

test("a token caller is nobody: it lists every submission and cannot publish anyway", async () => {
  const run = setup();
  await modernCall(run, "submit_item", { url: PAGE });
  const all = structured(await modernCall(run, "list_submissions", {}));
  assert.equal((all["submissions"] as unknown[]).length, 1);
  const forced = await modernCall(run, "force_publish", { url: PAGE });
  assert.deepEqual(forced.body?.["error"], {
    code: -32602,
    message: "Unknown tool: force_publish",
  });
});

test("on a site mounted under a path, every address a tool returns is under it", async () => {
  const run = setup({ access: "identity" }, {}, `${ORIGIN}/news/`);
  run.fetch.on(PAGE, {
    headers: { "content-type": "text/html" },
    body: "<article><p>Bought a keyboard.</p></article>",
  });
  const submitted = structured(await modernCall(run, "submit_item", { url: PAGE }, SATO));
  assert.equal(submitted["page"], `${ORIGIN}/news/s/submissions/?url=${encodeURIComponent(PAGE)}`);
  run.llm.answer("deep", judged);
  await run.drain();
  const forced = structured(await modernCall(run, "force_publish", { url: PAGE }, SATO));
  assert.equal(forced["status"], "published");
  assert.match(
    String(forced["entryUrl"]),
    /^https:\/\/news\.example\.com\/news\/e\/[0-9a-f]{64}$/u,
  );
  assert.equal(forced["page"], submitted["page"]);
});
