import assert from "node:assert/strict";
import { test } from "node:test";

import { createEngine } from "@tracker/engine";
import type { GuardedFetch } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import {
  documentRow,
  entryRow,
  fakeHash,
  readingRow,
  recordingLogger,
} from "@tracker/engine/testing";
import { memoryPlatform } from "@tracker/platform-memory";

import { ENGINE, composition } from "./composition.ts";

const GLM = "z-ai/glm-5.3-flash";
const DEEPSEEK = "deepseek/deepseek-v4.1-flash";

const NOTES = '- MCP `2026-07-28`: set `"protocol": "2026-07-28"` in `mcp.json` to use it.';
const WHOLE = 'Set `"protocol": "2026-07-28"` in `mcp.json` to use the stateless revision.';
// DeepSeek's answer on pi v1.8.0: a normal stop and valid JSON, cut where the model wrote the
// quote that opens `"protocol"` inside a code span.
const CUT = "Set `";
// Pi v0.99.0 fixed completion after a literal backtick. Whole, but the same bytes as a cut.
const SHOWN = "继承路径和 `@` 补全现在也支持反引号 `";

// What one model sends back: a point with a normal stop, a response the provider stopped by
// length, or an HTTP status.
type Reply = string | { readonly finish: "length" } | { readonly status: number };

function completion(content: string, finish = "stop"): Response {
  return Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "m",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finish }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  });
}

function scripted(replies: Readonly<Record<string, Reply>>, body: (text: string) => string) {
  const asked: string[] = [];
  const fetch: GuardedFetch = async (_url, init) => {
    const model = (JSON.parse(init?.body ?? "{}") as { model: string }).model;
    asked.push(model);
    const reply = replies[model] ?? WHOLE;
    if (typeof reply === "string") return completion(body(reply));
    if ("status" in reply) return Response.json({ error: "down" }, { status: reply.status });
    return completion(body(WHOLE).slice(0, 40), reply.finish);
  };
  return { asked, fetch };
}

function reading(point: string): string {
  return JSON.stringify({
    summary: "Pi speaks the stateless MCP revision.",
    points: [{ category: "new", protected: false, text: point, implication: null }],
    impact: 2,
  });
}

async function setup(replies: Readonly<Record<string, Reply>>) {
  const clock = manualClock(Date.UTC(2026, 11, 17));
  const { asked, fetch } = scripted(replies, reading);
  const platform = memoryPlatform({ clock, fetch, secrets: { COMMAND_CODE_API_KEY: "test" } });
  const ref = await platform.blobs.put(new TextEncoder().encode(NOTES));
  const facts = {
    kind: "github",
    repo: "earendil-works/pi",
    tag: "v1.8.0",
    version: "1.8.0",
    notesRef: ref,
    notesHash: ref,
    seenAt: clock.now(),
  };
  const entry = entryRow({ source: "changelog", key: "github/earendil-works/pi/v1.8.0", facts });
  await platform.store.insertEntry(entry);
  const engine = createEngine(composition(), platform, { ...ENGINE, log: recordingLogger() });
  const read = async () => {
    await engine.handle({ kind: "read", entry: entry.id });
    const stored = await platform.store.getEntry(entry.id);
    const kept = await platform.store.getReading(stored?.readingId ?? "");
    const points = kept?.document?.blocks.flatMap((block) =>
      block.kind === "points" ? block.items.map((item) => item.text) : [],
    );
    return { entry: stored, model: kept?.model, points };
  };
  return { platform, clock, asked, read, id: entry.id };
}

test("a reading that looks cut is replaced by the next model's clean one", async () => {
  const { asked, read, platform } = await setup({ [GLM]: CUT });
  const { entry, model, points } = await read();
  assert.deepEqual(asked, [GLM, DEEPSEEK]);
  assert.equal(entry?.status, "listed");
  assert.equal(model, `commandcode/${DEEPSEEK}`);
  assert.deepEqual(points, [WHOLE]);
  assert.deepEqual(await platform.store.listOpenIncidents(), []);
});

test("a whole reading that ends by showing a backtick is stored from the primary after one fallback call", async () => {
  const { asked, read, platform } = await setup({ [GLM]: SHOWN, [DEEPSEEK]: SHOWN });
  const { entry, model, points } = await read();
  assert.deepEqual(asked, [GLM, DEEPSEEK]);
  assert.equal(entry?.status, "listed");
  assert.equal(model, `commandcode/${GLM}`);
  assert.equal(points?.length, 1);
  assert.deepEqual(await platform.store.listOpenIncidents(), []);
});

test("a reading that looks cut is stored when the next model fails", async () => {
  for (const failing of [{ status: 500 }, { finish: "length" }] as const) {
    const { asked, read, platform } = await setup({ [GLM]: SHOWN, [DEEPSEEK]: failing });
    const { entry, model } = await read();
    assert.deepEqual(asked, [GLM, DEEPSEEK]);
    assert.equal(entry?.status, "listed");
    assert.equal(model, `commandcode/${GLM}`);
    assert.deepEqual(await platform.store.listOpenIncidents(), []);
  }
});

test("when every model stops short, the read is retried and then recorded as incomplete", async () => {
  const { platform, clock, asked, read, id } = await setup({
    [GLM]: { finish: "length" },
    [DEEPSEEK]: { finish: "length" },
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    const wakeAt = (await platform.store.getEntry(id))?.wakeAt ?? null;
    if (wakeAt !== null) clock.set(wakeAt);
    await read();
  }
  assert.equal(asked.length, 8);
  const entry = await platform.store.getEntry(id);
  assert.equal(entry?.status, "failed");
  assert.equal(entry?.readingId, null);
  const incidents = await platform.store.listOpenIncidents();
  assert.deepEqual(
    incidents.map((incident) => [incident.subject, incident.stage, incident.lastErrorCode]),
    [["changelog", "read", "incomplete_response"]],
  );
});

function brief(heading: string): string {
  return JSON.stringify({
    headline: "Pi 补全更顺手",
    sections: [{ heading, text: "Pi 修复了继承路径和 `@` 补全。", items: [1] }],
  });
}

test("a daily brief whose heading ends by showing a backtick is written", async () => {
  const heading = "补全键：反引号 `";
  const { asked, fetch } = scripted({ [GLM]: heading, [DEEPSEEK]: heading }, brief);
  const opens = Date.UTC(2026, 11, 15, 22, 30);
  const clock = manualClock(opens - 60 * 60_000);
  const platform = memoryPlatform({ clock, fetch, secrets: { COMMAND_CODE_API_KEY: "test" } });
  const entry = entryRow({
    source: "changelog",
    key: "github/earendil-works/pi/v0.99.0",
    status: "listed",
    outcome: "notify",
    tier: 3,
    readingId: fakeHash("reading"),
    listedAt: clock.now(),
  });
  await platform.store.insertEntry(entry);
  await platform.store.putReading(
    readingRow({ id: fakeHash("reading"), entryId: entry.id, document: documentRow() }),
  );
  const engine = createEngine(composition(), platform, { ...ENGINE, log: recordingLogger() });
  clock.set(opens);
  await engine.tick();
  await engine.handle({ kind: "digest", digest: "daily", period: "2026-12-16" });
  assert.deepEqual(asked, [GLM, DEEPSEEK]);
  const issue = await platform.store.getIssue("daily:2026-12-16");
  assert.equal(issue?.state, "written");
  assert.equal(issue?.model, `commandcode/${GLM}`);
  assert.deepEqual(await platform.store.listOpenIncidents(), []);
});
