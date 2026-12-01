import assert from "node:assert/strict";
import { test } from "node:test";

import { deliveryId, entryId, readingId } from "./ids.ts";
import { hashSchema } from "./records.ts";

test("ids are deterministic SHA-256 hex", async () => {
  const id = await entryId("hn", "41234567");
  assert.equal(id, await entryId("hn", "41234567"));
  assert.ok(hashSchema.safeParse(id).success);
  // SHA-256 of the JSON text ["entry","hn","41234567"]. Stored ids depend on it never changing.
  assert.equal(id, "f422ea0dfed41824147a6f13a39da9a929f49737a202c584481dbbc452a0e7b4");
});

test("parts cannot run into each other", async () => {
  assert.notEqual(await entryId("a", "b:c"), await entryId("a:b", "c"));
  assert.notEqual(await entryId("ab", "c"), await entryId("a", "bc"));
  assert.notEqual(await entryId("hn", "1"), await entryId("x", "1"));
});

test("id spaces are separate", async () => {
  assert.notEqual(await entryId("a", "b"), await deliveryId("a", "b"));
});

test("a reading id changes with each of its parts", async () => {
  const entry = await entryId("hn", "1");
  const base = await readingId(entry, 1, "i", "p");
  assert.equal(base, await readingId(entry, 1, "i", "p"));
  const other = await entryId("hn", "2");
  const others = await Promise.all([
    readingId(other, 1, "i", "p"),
    readingId(entry, 2, "i", "p"),
    readingId(entry, 1, "j", "p"),
    readingId(entry, 1, "i", "q"),
    readingId(entry, 1, "1", "p"),
  ]);
  assert.equal(new Set([base, ...others]).size, 6);
});

test("a delivery id is one per entry and output", async () => {
  const entry = await entryId("hn", "1");
  assert.equal(await deliveryId(entry, "news"), await deliveryId(entry, "news"));
  assert.notEqual(await deliveryId(entry, "news"), await deliveryId(entry, "ops"));
});
