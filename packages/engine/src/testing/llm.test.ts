import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";
import { z } from "zod";

import { scriptedLlm } from "./llm.ts";

const schema = z.object({ relevance: z.number() });
const ask = (role: "deep" | "fast") => ({ role, system: "s", prompt: `p-${role}`, schema });

test("scriptedLlm plays back answers per role and records requests", async () => {
  const llm = scriptedLlm()
    .answer("deep", { relevance: 1 })
    .answer(
      "fast",
      { relevance: 2 },
      { model: "small", usage: { inputTokens: 3, outputTokens: 4 } },
    )
    .answer("deep", { relevance: 3 });
  assert.deepStrictEqual(await llm.object(ask("fast")), {
    value: { relevance: 2 },
    model: "small",
    usage: { inputTokens: 3, outputTokens: 4 },
  });
  assert.deepStrictEqual(await llm.object(ask("deep")), {
    value: { relevance: 1 },
    model: "scripted-deep",
    usage: null,
  });
  assert.equal((await llm.object({ ...ask("deep"), timeoutMs: 5 })).value.relevance, 3);
  assert.deepStrictEqual(
    llm.requests.map((request) => [request.role, request.prompt, request.timeoutMs]),
    [
      ["fast", "p-fast", undefined],
      ["deep", "p-deep", undefined],
      ["deep", "p-deep", 5],
    ],
  );
  assert.equal(llm.remaining("deep"), 0);
});

test("scriptedLlm fails with a queued error, an unscripted role, or a schema mismatch", async () => {
  const llm = scriptedLlm()
    .fail("deep", new AppError("rate_limited", "slow down"))
    .answer("deep", { relevance: "high" });
  await assert.rejects(llm.object(ask("deep")), { code: "rate_limited" });
  await assert.rejects(llm.object(ask("deep")), { code: "invalid_response" });
  await assert.rejects(llm.object(ask("fast")), { code: "internal" });
  assert.equal(llm.requests.length, 3);
});
