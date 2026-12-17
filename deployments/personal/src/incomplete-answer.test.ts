import assert from "node:assert/strict";
import { test } from "node:test";

import { createEngine } from "@tracker/engine";
import type { GuardedFetch } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import { entryRow, recordingLogger } from "@tracker/engine/testing";
import { memoryPlatform } from "@tracker/platform-memory";

import { ENGINE, composition } from "./composition.ts";

const NOTES = '- MCP `2026-07-28`: set `"protocol": "2026-07-28"` in `mcp.json` to use it.';
const WHOLE = 'Set `"protocol": "2026-07-28"` in `mcp.json` to use the stateless revision.';
// DeepSeek's answer on pi v1.8.0: a normal stop and valid JSON, cut where the model wrote the
// quote that opens `"protocol"` inside a code span.
const CUT = "Set `";

function answer(point: string): string {
  return JSON.stringify({
    summary: "Pi speaks the stateless MCP revision.",
    points: [{ category: "new", text: point, implication: null }],
    impact: 2,
  });
}

function completion(content: string): Response {
  return Response.json({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "m",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  });
}

// Each target of the chain answers with the point its model is given here.
async function setup(points: Readonly<Record<string, string>>) {
  const clock = manualClock(Date.UTC(2026, 11, 17));
  const asked: string[] = [];
  const fetch: GuardedFetch = async (_url, init) => {
    const model = (JSON.parse(init?.body ?? "{}") as { model: string }).model;
    asked.push(model);
    return completion(answer(points[model] ?? WHOLE));
  };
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
  return { engine, platform, clock, asked, id: entry.id };
}

test("a reading cut inside a code span is never stored: the next model in the chain reads it", async () => {
  const { engine, platform, asked, id } = await setup({ "z-ai/glm-5.3-flash": CUT });
  await engine.handle({ kind: "read", entry: id });
  assert.deepEqual(asked, ["z-ai/glm-5.3-flash", "deepseek/deepseek-v4.1-flash"]);
  const entry = await platform.store.getEntry(id);
  assert.equal(entry?.status, "listed");
  const reading = await platform.store.getReading(entry?.readingId ?? "");
  assert.equal(reading?.model, "commandcode/deepseek/deepseek-v4.1-flash");
  const points = reading?.document?.blocks.flatMap((block) =>
    block.kind === "points" ? block.items.map((item) => item.text) : [],
  );
  assert.deepEqual(points, [WHOLE]);
});

// Pi v0.99.0 fixed completion after a literal backtick.
test("a whole reading with a backtick as content is stored from the first model", async () => {
  const point = "修复在反引号 ` 后无法补全继承路径或使用 @ 补全的问题。";
  const { engine, platform, asked, id } = await setup({ "z-ai/glm-5.3-flash": point });
  await engine.handle({ kind: "read", entry: id });
  assert.deepEqual(asked, ["z-ai/glm-5.3-flash"]);
  const entry = await platform.store.getEntry(id);
  assert.equal(entry?.status, "listed");
  const reading = await platform.store.getReading(entry?.readingId ?? "");
  assert.equal(reading?.model, "commandcode/z-ai/glm-5.3-flash");
});

test("when every model cuts its reading short, the read is retried and then recorded as incomplete", async () => {
  const { engine, platform, clock, asked, id } = await setup({
    "z-ai/glm-5.3-flash": CUT,
    "deepseek/deepseek-v4.1-flash": CUT,
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    const entry = await platform.store.getEntry(id);
    const wakeAt = entry?.wakeAt ?? null;
    if (wakeAt !== null) clock.set(wakeAt);
    await engine.handle({ kind: "read", entry: id });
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
