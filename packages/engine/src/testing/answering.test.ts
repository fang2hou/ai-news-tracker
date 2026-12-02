import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { answeringLlm } from "./answering.ts";

const schema = z.object({ n: z.number() });

test("answeringLlm answers from the parsed prompt through the request's schema", async () => {
  const seen: unknown[] = [];
  const llm = answeringLlm(({ role, prompt }) => {
    seen.push([role, prompt]);
    return { n: 1, extra: true };
  });
  const result = await llm.object({ role: "fast", system: "s", prompt: '{"q":1}', schema });
  assert.deepEqual(result, { value: { n: 1 }, model: "offline/notes", usage: null });
  assert.deepEqual(seen, [["fast", { q: 1 }]]);
});

function ask(answer: unknown, prompt = "{}") {
  return answeringLlm(() => answer).object({ role: "deep", system: "s", prompt, schema });
}

test("answeringLlm fails with invalid_response without an answer, JSON or a fitting value", async () => {
  await assert.rejects(ask(undefined), { code: "invalid_response" });
  await assert.rejects(ask({ n: 1 }, "not json"), { code: "invalid_response" });
  await assert.rejects(ask({ n: "x" }), { code: "invalid_response" });
});
