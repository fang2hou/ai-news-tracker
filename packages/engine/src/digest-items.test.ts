import assert from "node:assert/strict";
import { test } from "node:test";

import { digestItems } from "./digest-items.ts";
import { memoryStore } from "./memory/store.ts";
import type { EngineStore } from "./store.ts";
import { TEST_EPOCH, deliveryRow, entryRow, readingRow } from "./testing/rows.ts";
import { recordingLogger } from "./testing/logger.ts";

const HOUR = 3_600_000;

// Counts every call a store gets, by method.
function counted(store: EngineStore): { store: EngineStore; calls: Map<string, number> } {
  const calls = new Map<string, number>();
  const wrapped = new Proxy(store, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);
      if (typeof value !== "function" || typeof name !== "string") return value;
      return (...args: unknown[]) => {
        calls.set(name, (calls.get(name) ?? 0) + 1);
        return Reflect.apply(value, target, args) as unknown;
      };
    },
  });
  return { store: wrapped, calls };
}

async function listedWeek(store: EngineStore, count: number): Promise<void> {
  for (let n = 0; n < count; n += 1) {
    const entry = entryRow({
      source: n % 3 === 0 ? "releases" : "stories",
      key: `k${n}`,
      status: "listed",
      outcome: "notify",
      tier: 2,
      listedAt: TEST_EPOCH + n * HOUR,
    });
    const reading = readingRow({ entryId: entry.id, evidenceRef: `blob-${n}` });
    await store.insertEntry({ ...entry, readingId: reading.id });
    await store.putReading(reading);
    if (n % 5 === 0) {
      await store.insertDelivery(deliveryRow({ entryId: entry.id, state: "sent" }));
    }
  }
}

test("a window of hundreds of items is read in three store calls a page, never one per item", async () => {
  const base = memoryStore();
  await listedWeek(base, 250);
  const { store, calls } = counted(base);
  const items = await digestItems(
    store,
    { key: "w", windowStart: TEST_EPOCH, windowEnd: TEST_EPOCH + 250 * HOUR },
    recordingLogger(),
    (source) => source === "releases",
  );
  assert.equal(items.length, 250);
  assert.deepStrictEqual(Object.fromEntries(calls), {
    listTimeline: 3,
    getReadings: 3,
    listDeliveriesOf: 3,
  });
  assert.equal(items.filter((item) => item.delivered).length, 50);
  assert.equal(items.filter((item) => item.release).length, 84);
  assert.ok(
    items.every(
      (item, at) => at === 0 || (items[at - 1]?.entry.listedAt ?? 0) >= (item.entry.listedAt ?? 0),
    ),
  );
});

test("a window stops at the first page that reaches back past its start", async () => {
  const base = memoryStore();
  await listedWeek(base, 250);
  const { store, calls } = counted(base);
  const items = await digestItems(
    store,
    { key: "w", windowStart: TEST_EPOCH + 200 * HOUR, windowEnd: TEST_EPOCH + 250 * HOUR },
    recordingLogger(),
  );
  assert.equal(items.length, 50);
  assert.equal(calls.get("listTimeline"), 1);
  assert.ok(items.every((item) => !item.release));
});
