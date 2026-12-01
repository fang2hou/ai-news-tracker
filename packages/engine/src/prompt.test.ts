import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { promptHash } from "./prompt.ts";

const judgment = () =>
  z.object({
    relevance: z.number().int().min(0).max(3).describe("How relevant the story is"),
    why: z.string(),
  });

test("the same text and an equal schema give the same hash", async () => {
  const hash = await promptHash("You are an editor.", judgment());
  assert.equal(hash, await promptHash("You are an editor.", judgment()));
  // Pinned: if a zod upgrade changes its JSON Schema output, every stored reading is invalidated
  // at once, and this is where that shows.
  assert.equal(hash, "80f7e39f5ecf8e4ca48fec55953583f73f0aa0693f1485264d7756ba107e438a");
});

test("the hash changes with the system text", async () => {
  assert.notEqual(
    await promptHash("You are an editor.", judgment()),
    await promptHash("You are an editor. Write in Japanese.", judgment()),
  );
});

test("the hash changes with the schema, its descriptions and its field order", async () => {
  const base = await promptHash("s", judgment());
  const variants = await Promise.all([
    promptHash("s", judgment().extend({ tier: z.number() })),
    promptHash("s", z.object({ relevance: z.number().int().min(0).max(3), why: z.string() })),
    promptHash("s", z.object({ why: z.string(), relevance: judgment().shape.relevance })),
    promptHash("s", judgment().extend({ relevance: z.number().int().min(0).max(5) })),
  ]);
  assert.equal(new Set([base, ...variants]).size, 5);
});

test("a schema JSON Schema cannot fully express still hashes", async () => {
  const schema = z.object({ at: z.date(), n: z.string().transform(Number) });
  assert.match(await promptHash("s", schema), /^[0-9a-f]{64}$/u);
});
