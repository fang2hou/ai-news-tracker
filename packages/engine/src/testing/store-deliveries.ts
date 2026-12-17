import assert from "node:assert/strict";
import { describe } from "node:test";

import type { Delivery, DeliveryState } from "../records.ts";
import type { EngineStore } from "../store.ts";
import { race } from "./concurrency.ts";
import type { StoreTest } from "./concurrency.ts";
import { TEST_EPOCH as T, deliveryRow, fakeHash } from "./rows.ts";

const ROUTE = "alpha>news";
const OTHER_ROUTE = "alpha[x]>news";
const PACE = 600_000;

// A pending row on ROUTE for its own entry; `name` keeps ids apart.
function pending(name: string, overrides: Partial<Delivery> = {}): Delivery {
  return deliveryRow({ entryId: fakeHash(`entry:${name}`), route: ROUTE, ...overrides });
}

async function insertAll(store: EngineStore, rows: readonly Delivery[]): Promise<void> {
  for (const row of rows) assert.equal(await store.insertDelivery(row), true);
}

export function deliveryContract(it: StoreTest): void {
  describe("insertDelivery", () => {
    it("writes a new row and getDelivery returns it verbatim", async (store) => {
      const row = deliveryRow({
        dryRun: true,
        notBefore: T + 5,
        attempts: 2,
        providerMessageId: "m-1",
        lastErrorCode: "timeout",
        updatedAt: T + 9,
      });
      assert.equal(await store.insertDelivery(row), true);
      assert.deepStrictEqual(await store.getDelivery(row.id), row);
    });

    it("getDelivery returns null for a missing id", async (store) => {
      assert.equal(await store.getDelivery(fakeHash("missing")), null);
    });

    it("revives a skipped delivery to pending", async (store) => {
      const skipped = deliveryRow({ state: "skipped", tier: 1 });
      await store.insertDelivery(skipped);
      const revived = deliveryRow({
        state: "pending",
        tier: 3,
        createdAt: T + 50,
        updatedAt: T + 50,
      });
      assert.equal(await store.insertDelivery(revived), true);
      assert.deepStrictEqual(await store.getDelivery(skipped.id), revived);
    });

    it("does not overwrite a skipped delivery with anything but pending", async (store) => {
      const skipped = deliveryRow({ state: "skipped" });
      await store.insertDelivery(skipped);
      for (const state of ["skipped", "sent", "failed", "expired"] as const) {
        const next = deliveryRow({
          state,
          tier: 3,
          ...(state === "skipped" ? { skippedReason: "route.paused" } : {}),
        });
        assert.equal(await store.insertDelivery(next), false, state);
      }
      assert.deepStrictEqual(await store.getDelivery(skipped.id), skipped);
    });

    it("never touches a stored row in any other state", async (store) => {
      const states: readonly DeliveryState[] = [
        "pending",
        "sending",
        "sent",
        "failed",
        "unknown",
        "expired",
      ];
      for (const state of states) {
        const stored = deliveryRow({ entryId: fakeHash(state), state, attempts: 1 });
        await store.insertDelivery(stored);
        const again = deliveryRow({ entryId: fakeHash(state), state: "pending", tier: 3 });
        assert.equal(await store.insertDelivery(again), false, state);
        assert.deepStrictEqual(await store.getDelivery(stored.id), stored, state);
      }
    });

    it("of concurrent revivals of one skipped delivery exactly one writes", async (store) => {
      await store.insertDelivery(deliveryRow({ state: "skipped" }));
      const results = await race((i) => store.insertDelivery(deliveryRow({ createdAt: T + i })));
      assert.equal(results.filter(Boolean).length, 1);
    });

    it("listDeliveries lists one entry's rows in ascending createdAt", async (store) => {
      const entryId = fakeHash("entry:listed");
      const late = deliveryRow({ entryId, output: "late", createdAt: T + 2 });
      const early = deliveryRow({ entryId, output: "early", createdAt: T + 1, state: "skipped" });
      await insertAll(store, [late, early, deliveryRow({ output: "elsewhere" })]);
      assert.deepStrictEqual(await store.listDeliveries(entryId), [early, late]);
      assert.deepStrictEqual(await store.listDeliveries(fakeHash("none")), []);
    });

    it("listDeliveriesOf lists the rows of every entry it is given and no other", async (store) => {
      const one = deliveryRow({ entryId: fakeHash("entry:one"), output: "a" });
      const two = deliveryRow({ entryId: fakeHash("entry:one"), output: "b" });
      const three = deliveryRow({ entryId: fakeHash("entry:two"), output: "a" });
      await insertAll(store, [one, two, three, deliveryRow({ entryId: fakeHash("entry:three") })]);
      const found = await store.listDeliveriesOf([fakeHash("entry:one"), fakeHash("entry:two")]);
      assert.deepStrictEqual(
        found.map((row) => row.id).toSorted(),
        [one, two, three].map((row) => row.id).toSorted(),
      );
      assert.deepStrictEqual(await store.listDeliveriesOf([]), []);
    });
  });

  describe("claimNextDelivery", () => {
    it("returns idle on an empty route", async (store) => {
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE }), {
        kind: "idle",
      });
    });

    it("claims by tier, then age, then id, setting only the documented fields", async (store) => {
      const ids = [fakeHash("x"), fakeHash("y")].toSorted();
      const rows = [
        pending("old-low", { tier: 1, createdAt: T - 100 }),
        pending("new-high", { tier: 3, createdAt: T - 10 }),
        pending("old-high", { tier: 3, createdAt: T - 20, attempts: 2 }),
        pending("tie-b", { id: ids[1] ?? "", tier: 2, createdAt: T - 50 }),
        pending("tie-a", { id: ids[0] ?? "", tier: 2, createdAt: T - 50 }),
      ];
      await insertAll(store, rows);
      const order: string[] = [];
      for (let step = 0; step < rows.length; step += 1) {
        const now = T + step;
        const claim = await store.claimNextDelivery(ROUTE, { now, paceMs: 0 });
        assert.equal(claim.kind, "claimed");
        const before = rows.find((row) => row.id === claim.delivery.id);
        assert.ok(before);
        const expected: Delivery = {
          ...before,
          state: "sending",
          attempts: before.attempts + 1,
          updatedAt: now,
        };
        assert.deepStrictEqual(claim.delivery, expected);
        assert.deepStrictEqual(await store.getDelivery(before.id), expected);
        order.push(before.entryId);
        await store.settleDelivery({ ...expected, state: "sent", updatedAt: now });
      }
      assert.deepStrictEqual(
        order,
        ["old-high", "new-high", "tie-a", "tie-b", "old-low"].map((name) =>
          fakeHash(`entry:${name}`),
        ),
      );
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T + 10, paceMs: 0 }), {
        kind: "idle",
      });
    });

    it("returns busy while a sending row exists, before pacing", async (store) => {
      await insertAll(store, [
        pending("sending", { state: "sending", attempts: 1, updatedAt: T - 1 }),
        pending("sent", { state: "sent", updatedAt: T - 1 }),
        pending("waiting", { tier: 3 }),
      ]);
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE }), {
        kind: "busy",
      });
    });

    it("returns paced until the newest sent or unknown row's pace window ends", async (store) => {
      await insertAll(store, [
        pending("sent", { state: "sent", updatedAt: T - 300_000 }),
        pending("unknown", { state: "unknown", updatedAt: T - 100_000 }),
        pending("older", { state: "sent", updatedAt: T - 500_000 }),
        pending("waiting"),
      ]);
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE }), {
        kind: "paced",
        until: T - 100_000 + PACE,
      });
      const waiting = pending("waiting");
      assert.deepStrictEqual(await store.getDelivery(waiting.id), waiting);
    });

    it("counts dry-run rows when pacing", async (store) => {
      await insertAll(store, [
        pending("dry", { state: "sent", dryRun: true, updatedAt: T - 1 }),
        pending("waiting", { dryRun: true }),
      ]);
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE }), {
        kind: "paced",
        until: T - 1 + PACE,
      });
    });

    it("stops pacing once the window has passed", async (store) => {
      await insertAll(store, [
        pending("sent", { state: "sent", updatedAt: T - PACE }),
        pending("waiting"),
      ]);
      const claim = await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE });
      assert.equal(claim.kind, "claimed");
      assert.equal(claim.delivery.id, pending("waiting").id);
    });

    it("does not pace on failed, expired or skipped rows", async (store) => {
      await insertAll(store, [
        pending("failed", { state: "failed", updatedAt: T }),
        pending("expired", { state: "expired", updatedAt: T }),
        pending("skipped", { state: "skipped", updatedAt: T }),
        pending("waiting"),
      ]);
      const claim = await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE });
      assert.equal(claim.kind, "claimed");
      assert.equal(claim.delivery.id, pending("waiting").id);
    });

    it("treats paceMs 0 as no pacing, even for a row updated after now", async (store) => {
      await insertAll(store, [
        pending("sent", { state: "sent", updatedAt: T + 1000 }),
        pending("unknown", { state: "unknown", updatedAt: T }),
        pending("waiting"),
      ]);
      const claim = await store.claimNextDelivery(ROUTE, { now: T, paceMs: 0 });
      assert.equal(claim.kind, "claimed");
    });

    it("honors notBefore from the instant it is reached", async (store) => {
      await insertAll(store, [
        pending("held", { tier: 3, notBefore: T + 1 }),
        pending("due", { tier: 1, notBefore: T }),
      ]);
      const first = await store.claimNextDelivery(ROUTE, { now: T, paceMs: 0 });
      assert.equal(first.kind, "claimed");
      assert.equal(first.delivery.id, pending("due").id);
      await store.settleDelivery({ ...first.delivery, state: "sent" });
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: 0 }), {
        kind: "idle",
      });
      const later = await store.claimNextDelivery(ROUTE, { now: T + 1, paceMs: 0 });
      assert.equal(later.kind, "claimed");
      assert.equal(later.delivery.id, pending("held").id);
    });

    it("does not look at expiresAt", async (store) => {
      await insertAll(store, [pending("stale", { expiresAt: T - 1 })]);
      const claim = await store.claimNextDelivery(ROUTE, { now: T, paceMs: 0 });
      assert.equal(claim.kind, "claimed");
    });

    it("keeps routes independent, including routes to the same output", async (store) => {
      await insertAll(store, [
        pending("a-sending", { state: "sending", attempts: 1 }),
        pending("a-sent", { state: "sent", updatedAt: T - 1, output: "other" }),
        pending("b-waiting", { route: OTHER_ROUTE }),
      ]);
      const claim = await store.claimNextDelivery(OTHER_ROUTE, { now: T, paceMs: PACE });
      assert.equal(claim.kind, "claimed");
      assert.equal(claim.delivery.id, pending("b-waiting").id);
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE }), {
        kind: "busy",
      });
    });

    it("never claims another route's rows", async (store) => {
      await insertAll(store, [pending("b-waiting", { route: OTHER_ROUTE })]);
      assert.deepStrictEqual(await store.claimNextDelivery(ROUTE, { now: T, paceMs: 0 }), {
        kind: "idle",
      });
    });

    it("of concurrent claims on one route exactly one is claimed and the rest are busy", async (store) => {
      const rows = Array.from({ length: 10 }, (_, i) => pending(`r${i}`, { createdAt: T - i }));
      await insertAll(store, rows);
      const claims = await race(() => store.claimNextDelivery(ROUTE, { now: T, paceMs: PACE }));
      assert.equal(claims.filter((claim) => claim.kind === "claimed").length, 1);
      assert.equal(claims.filter((claim) => claim.kind === "busy").length, claims.length - 1);
      const sending = await Promise.all(rows.map((row) => store.getDelivery(row.id)));
      assert.equal(sending.filter((row) => row?.state === "sending").length, 1);
    });

    it("lets concurrent claims on different routes all succeed", async (store) => {
      const routes = Array.from({ length: 10 }, (_, i) => `alpha>out-${i}`);
      await insertAll(
        store,
        routes.map((route, i) => pending(`r${i}`, { route, output: `out-${i}` })),
      );
      const claims = await Promise.all(
        routes.map((route) => store.claimNextDelivery(route, { now: T, paceMs: PACE })),
      );
      assert.deepStrictEqual(
        claims.map((claim) => claim.kind),
        routes.map(() => "claimed"),
      );
    });
  });

  describe("settleDelivery", () => {
    it("replaces a sending row with the same attempts", async (store) => {
      await insertAll(store, [pending("one")]);
      const claim = await store.claimNextDelivery(ROUTE, { now: T, paceMs: 0 });
      assert.equal(claim.kind, "claimed");
      const settled: Delivery = {
        ...claim.delivery,
        state: "sent",
        providerMessageId: "m-1",
        updatedAt: T + 5,
      };
      assert.equal(await store.settleDelivery(settled), true);
      assert.deepStrictEqual(await store.getDelivery(settled.id), settled);
      assert.equal(await store.settleDelivery({ ...settled, state: "failed" }), false);
      assert.deepStrictEqual(await store.getDelivery(settled.id), settled);
    });

    it("refuses a stale attempt and writes nothing", async (store) => {
      const sending = pending("one", { state: "sending", attempts: 2 });
      await insertAll(store, [sending]);
      for (const attempts of [1, 3]) {
        assert.equal(await store.settleDelivery({ ...sending, state: "unknown", attempts }), false);
      }
      assert.deepStrictEqual(await store.getDelivery(sending.id), sending);
    });

    it("refuses a row that is not sending, or missing", async (store) => {
      const row = pending("one");
      await insertAll(store, [row]);
      assert.equal(await store.settleDelivery({ ...row, state: "sent" }), false);
      assert.deepStrictEqual(await store.getDelivery(row.id), row);
      const missing = pending("missing", { attempts: 1 });
      assert.equal(await store.settleDelivery({ ...missing, state: "sent" }), false);
      assert.equal(await store.getDelivery(missing.id), null);
    });

    it("of concurrent settles of one attempt exactly one writes", async (store) => {
      const sending = pending("one", { state: "sending", attempts: 1 });
      await insertAll(store, [sending]);
      const results = await race((i) =>
        store.settleDelivery({ ...sending, state: i % 2 === 0 ? "sent" : "unknown" }),
      );
      assert.equal(results.filter(Boolean).length, 1);
    });
  });

  describe("replanDelivery", () => {
    const reread = { readingId: fakeHash("reading:2"), mode: "send", updated: true } as const;

    it("replaces a settled row that still matches with the pending plan", async (store) => {
      for (const state of ["sent", "failed", "unknown", "expired"] as const) {
        const settled = pending(state, {
          state,
          attempts: 2,
          providerMessageId: state === "sent" ? "m-1" : null,
          updatedAt: T + 3,
        });
        await insertAll(store, [settled]);
        const next: Delivery = {
          ...settled,
          state: "pending",
          attempts: 0,
          notBefore: null,
          expiresAt: T + 99,
          lastErrorCode: null,
          updatedAt: T + 10,
          reread,
        };
        assert.equal(await store.replanDelivery(settled, next), true, state);
        assert.deepStrictEqual(await store.getDelivery(settled.id), next, state);
      }
    });

    it("writes nothing when the stored row moved on, or is not settled", async (store) => {
      const settled = pending("one", { state: "sent", attempts: 1, updatedAt: T + 3 });
      await insertAll(store, [settled]);
      const next: Delivery = { ...settled, state: "pending", attempts: 0, reread };
      for (const previous of [
        { ...settled, updatedAt: T + 4 },
        { ...settled, attempts: 2 },
        { ...settled, state: "unknown" as const },
      ]) {
        assert.equal(await store.replanDelivery(previous, next), false);
      }
      assert.deepStrictEqual(await store.getDelivery(settled.id), settled);
      for (const state of ["pending", "sending", "skipped"] as const) {
        const row = pending(`other-${state}`, { state, attempts: state === "sending" ? 1 : 0 });
        await insertAll(store, [row]);
        assert.equal(
          await store.replanDelivery(row, {
            ...row,
            state: "pending",
            skippedReason: null,
            reread,
          }),
          false,
          state,
        );
        assert.deepStrictEqual(await store.getDelivery(row.id), row, state);
      }
      const missing = pending("missing", { state: "sent" });
      assert.equal(await store.replanDelivery(missing, { ...missing, state: "pending" }), false);
      assert.equal(await store.getDelivery(missing.id), null);
    });

    it("of concurrent plans from one settled row exactly one writes", async (store) => {
      const settled = pending("one", { state: "sent", attempts: 1, providerMessageId: "m-1" });
      await insertAll(store, [settled]);
      const results = await race((i) =>
        store.replanDelivery(settled, {
          ...settled,
          state: "pending",
          attempts: 0,
          updatedAt: T + i + 1,
          reread,
        }),
      );
      assert.equal(results.filter(Boolean).length, 1);
    });
  });

  describe("listStaleSending", () => {
    it("lists a route's sending rows up to and including before, oldest first, bounded", async (store) => {
      const rows = [
        pending("newer", { state: "sending", attempts: 1, updatedAt: T - 10 }),
        pending("oldest", { state: "sending", attempts: 1, updatedAt: T - 30 }),
        pending("edge", { state: "sending", attempts: 1, updatedAt: T }),
        pending("fresh", { state: "sending", attempts: 1, updatedAt: T + 1 }),
        pending("pending", { updatedAt: T - 100 }),
        pending("sent", { state: "sent", updatedAt: T - 100 }),
        pending("other", { route: OTHER_ROUTE, state: "sending", attempts: 1, updatedAt: T - 100 }),
      ];
      await insertAll(store, rows);
      const stale = await store.listStaleSending({ route: ROUTE, before: T, limit: 10 });
      assert.deepStrictEqual(stale, [rows[1], rows[0], rows[2]]);
      const bounded = await store.listStaleSending({ route: ROUTE, before: T, limit: 2 });
      assert.deepStrictEqual(bounded, [rows[1], rows[0]]);
    });
  });
}
