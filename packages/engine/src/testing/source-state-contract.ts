import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { manualClock } from "../memory/clock.ts";
import type { ManualClock } from "../memory/clock.ts";
import type { SourceState } from "../ports.ts";
import type { Stored } from "../records.ts";
import { race } from "./concurrency.ts";
import { TEST_EPOCH as T } from "./rows.ts";

export type SourceStateFactory = (source: string) => SourceState;

type StateTest = (
  title: string,
  body: (state: SourceStateFactory, clock: ManualClock) => Promise<void>,
) => void;

const keysOf = (rows: readonly Stored[]): string[] => rows.map((row) => row.key);

/**
 * Every documented rule of `SourceState`, against any implementation. `make` is called once per
 * test with the manual clock the suite moves, and returns the per-source factory that
 * `Platform.state` is. The implementation must read time from that clock, never from the system.
 *
 * Beyond the doc comments it pins down three readings: a row is absent from the instant
 * `now >= expiresAt`; an absent (expired) row counts as missing everywhere, so `ifVersion: 0`
 * may write it and its version starts again at 1; and keys sort in Unicode code point order,
 * which is UTF-8 byte order.
 */
export function sourceStateContract(
  name: string,
  make: (clock: ManualClock) => SourceStateFactory | Promise<SourceStateFactory>,
): void {
  const it: StateTest = (title, body) => {
    test(title, async () => {
      const clock = manualClock(T);
      await body(await make(clock), clock);
    });
  };

  describe(`SourceState contract: ${name}`, () => {
    it("put stores a value that get returns, starting at version 1", async (factory) => {
      const state = factory("alpha");
      const value = { seen: ["a", "b"], score: 1.5, nested: { ok: true, none: null } };
      assert.equal(await state.put("p", "k", value), true);
      assert.deepStrictEqual(await state.get("p", "k"), { key: "k", value, version: 1 });
    });

    it("get returns null for a missing row", async (factory) => {
      assert.equal(await factory("alpha").get("p", "k"), null);
    });

    it("stores any JSON value, including scalars and null", async (factory) => {
      const state = factory("alpha");
      const values = [null, 0, -1.25, "", "text", false, [], {}, [1, "two", null, { three: 3 }]];
      for (const [index, value] of values.entries()) {
        await state.put("p", `k${index}`, value);
        assert.deepStrictEqual((await state.get("p", `k${index}`))?.value, value);
      }
    });

    it("grows the version by 1 on every successful put", async (factory) => {
      const state = factory("alpha");
      for (let i = 1; i <= 3; i += 1) await state.put("p", "k", i);
      assert.deepStrictEqual(await state.get("p", "k"), { key: "k", value: 3, version: 3 });
    });

    it("writes with ifVersion only when it matches the stored version", async (factory) => {
      const state = factory("alpha");
      assert.equal(await state.put("p", "k", "first", { ifVersion: 0 }), true);
      assert.equal(await state.put("p", "k", "again", { ifVersion: 0 }), false);
      assert.equal(await state.put("p", "k", "stale", { ifVersion: 2 }), false);
      assert.equal(await state.put("p", "k", "second", { ifVersion: 1 }), true);
      assert.deepStrictEqual(await state.get("p", "k"), { key: "k", value: "second", version: 2 });
    });

    it("refuses ifVersion above 0 on a missing row", async (factory) => {
      const state = factory("alpha");
      assert.equal(await state.put("p", "k", "x", { ifVersion: 1 }), false);
      assert.equal(await state.get("p", "k"), null);
    });

    it("of concurrent puts with one ifVersion exactly one writes", async (factory) => {
      const state = factory("alpha");
      await state.put("p", "k", "start");
      const results = await race((i) => state.put("p", "k", i, { ifVersion: 1 }));
      assert.equal(results.filter(Boolean).length, 1);
      assert.deepStrictEqual(await state.get("p", "k"), {
        key: "k",
        value: results.indexOf(true),
        version: 2,
      });
    });

    it("of concurrent creates with ifVersion 0 exactly one writes", async (factory) => {
      const state = factory("alpha");
      const results = await race((i) => state.put("p", "k", i, { ifVersion: 0 }));
      assert.equal(results.filter(Boolean).length, 1);
    });

    it("gives concurrent unconditional puts distinct versions", async (factory) => {
      const state = factory("alpha");
      const results = await race((i) => state.put("p", "k", i));
      assert.ok(results.every(Boolean));
      assert.equal((await state.get("p", "k"))?.version, results.length);
    });

    it("deletes a row, and deleting a missing row is not an error", async (factory) => {
      const state = factory("alpha");
      await state.put("p", "k", 1);
      await state.put("p", "k", 2);
      await state.delete("p", "k");
      assert.equal(await state.get("p", "k"), null);
      await state.delete("p", "k");
      await state.delete("never", "written");
      assert.equal(await state.put("p", "k", 3, { ifVersion: 0 }), true);
      assert.equal((await state.get("p", "k"))?.version, 1);
    });

    it("hides a row from the instant its expiresAt is reached", async (factory, clock) => {
      const state = factory("alpha");
      await state.put("p", "k", "v", { expiresAt: T + 1000 });
      clock.set(T + 999);
      assert.deepStrictEqual(await state.get("p", "k"), { key: "k", value: "v", version: 1 });
      clock.set(T + 1000);
      assert.equal(await state.get("p", "k"), null);
      assert.deepStrictEqual(await state.list("p"), []);
    });

    it("treats an expired row as missing for ifVersion and versions", async (factory, clock) => {
      const state = factory("alpha");
      await state.put("p", "k", "old");
      await state.put("p", "k", "old", { expiresAt: T + 10 });
      clock.set(T + 10);
      assert.equal(await state.put("p", "k", "stale", { ifVersion: 2 }), false);
      assert.equal(await state.put("p", "k", "new", { ifVersion: 0 }), true);
      assert.deepStrictEqual(await state.get("p", "k"), { key: "k", value: "new", version: 1 });
    });

    it("drops an earlier expiresAt on a put without one", async (factory, clock) => {
      const state = factory("alpha");
      await state.put("p", "k", 1, { expiresAt: T + 10 });
      await state.put("p", "k", 2);
      clock.set(T + 1_000_000);
      assert.deepStrictEqual(await state.get("p", "k"), { key: "k", value: 2, version: 2 });
    });

    it("keeps sources apart", async (factory) => {
      const alpha = factory("alpha");
      const beta = factory("beta");
      await alpha.put("p", "k", "alpha");
      assert.equal(await beta.get("p", "k"), null);
      assert.deepStrictEqual(await beta.list("p"), []);
      assert.equal(await beta.put("p", "k", "beta", { ifVersion: 0 }), true);
      await beta.delete("p", "k");
      assert.deepStrictEqual(await alpha.get("p", "k"), { key: "k", value: "alpha", version: 1 });
    });

    it("keeps partitions apart", async (factory) => {
      const state = factory("alpha");
      await state.put("one", "k", 1);
      await state.put("two", "k", 2);
      assert.equal((await state.get("one", "k"))?.value, 1);
      assert.deepStrictEqual(keysOf(await state.list("one")), ["k"]);
    });

    it("does not let a source or partition name imitate a separator", async (factory) => {
      await factory("a").put("b:c", "k", "first");
      await factory("a:b").put("c", "k", "second");
      await factory("alpha").put("p\u0000q", "k", "third");
      assert.equal((await factory("a").get("b:c", "k"))?.value, "first");
      assert.equal((await factory("a:b").get("c", "k"))?.value, "second");
      assert.equal(await factory("alpha").get("p", "q\u0000k"), null);
    });

    it("lists a partition in ascending key order with a default limit of 100", async (factory) => {
      const state = factory("alpha");
      const keys = Array.from({ length: 120 }, (_, i) => `k${String(i).padStart(3, "0")}`);
      for (const key of keys.toReversed()) await state.put("p", key, key);
      const rows = await state.list("p");
      assert.deepStrictEqual(keysOf(rows), keys.slice(0, 100));
      assert.deepStrictEqual(rows[0], { key: "k000", value: "k000", version: 1 });
    });

    it("bounds a range with from inclusive and to exclusive, in either direction", async (factory) => {
      const state = factory("alpha");
      for (const key of ["a", "b", "c", "d", "e"]) await state.put("p", key, key);
      assert.deepStrictEqual(keysOf(await state.list("p", { from: "b", to: "d" })), ["b", "c"]);
      assert.deepStrictEqual(keysOf(await state.list("p", { from: "b", to: "d", reverse: true })), [
        "c",
        "b",
      ]);
      assert.deepStrictEqual(keysOf(await state.list("p", { from: "bb" })), ["c", "d", "e"]);
      assert.deepStrictEqual(keysOf(await state.list("p", { to: "c", reverse: true })), ["b", "a"]);
      assert.deepStrictEqual(keysOf(await state.list("p", { reverse: true, limit: 2 })), [
        "e",
        "d",
      ]);
      assert.deepStrictEqual(keysOf(await state.list("p", { from: "c", limit: 1 })), ["c"]);
      assert.deepStrictEqual(await state.list("p", { from: "d", to: "b" }), []);
    });

    it("sorts keys by code point, which is UTF-8 byte order", async (factory) => {
      const state = factory("alpha");
      const keys = ["a", "B", "10", "9", "a b", "ab", "é", "～", "\u{1f600}"];
      for (const key of keys) await state.put("p", key, key);
      assert.deepStrictEqual(keysOf(await state.list("p")), [
        "10",
        "9",
        "B",
        "a",
        "a b",
        "ab",
        "é",
        "～",
        "\u{1f600}",
      ]);
    });

    it("skips expired rows before applying the limit", async (factory, clock) => {
      const state = factory("alpha");
      await state.put("p", "a", 1, { expiresAt: T + 5 });
      await state.put("p", "b", 2, { expiresAt: T + 5 });
      await state.put("p", "c", 3);
      await state.put("p", "d", 4);
      clock.set(T + 5);
      assert.deepStrictEqual(keysOf(await state.list("p", { limit: 2 })), ["c", "d"]);
    });
  });
}
