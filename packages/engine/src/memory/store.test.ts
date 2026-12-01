import assert from "node:assert/strict";
import { test } from "node:test";

import { engineStoreContract } from "../testing/engine-store-contract.ts";
import { TEST_EPOCH, deliveryRow, entryRow } from "../testing/rows.ts";
import { memoryStore } from "./store.ts";

engineStoreContract("memoryStore", memoryStore);

test("memoryStore rejects an invalid row", async () => {
  await assert.rejects(memoryStore().insertEntry({ ...entryRow(), url: "not a url" }), {
    code: "invalid_data",
  });
});

test("memoryStore keeps its rows apart from the caller's objects", async () => {
  const store = memoryStore();
  const entry = entryRow({ tags: ["a"] });
  await store.insertEntry(entry);
  const read = await store.getEntry(entry.id);
  assert.ok(read);
  (read.tags as string[]).push("b");
  assert.deepStrictEqual((await store.getEntry(entry.id))?.tags, ["a"]);
});

test("memoryStore refuses to settle a delivery as sending", async () => {
  const store = memoryStore();
  const row = deliveryRow({ state: "sending", attempts: 1 });
  await store.insertDelivery(row);
  await assert.rejects(store.settleDelivery({ ...row, updatedAt: TEST_EPOCH + 1 }), {
    code: "internal",
  });
});

test("memoryStore rejects a malformed timeline cursor", async () => {
  await assert.rejects(memoryStore().listTimeline({ limit: 1, cursor: "nope" }), {
    code: "invalid_data",
  });
});
