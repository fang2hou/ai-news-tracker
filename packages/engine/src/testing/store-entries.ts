import assert from "node:assert/strict";
import { describe } from "node:test";

import type { Entry } from "../records.ts";
import { RACERS, race } from "./concurrency.ts";
import type { StoreTest } from "./concurrency.ts";
import { TEST_EPOCH as T, entryRow, fakeHash, readingRow, verdictRow } from "./rows.ts";

const LEASE = 60_000;

function listed(key: string, listedAt: number, extra: Partial<Entry> = {}): Entry {
  return entryRow({ key, listedAt, status: "listed", outcome: "timeline", ...extra });
}

export function entryContract(it: StoreTest): void {
  describe("entries", () => {
    it("insertEntry writes a new row and getEntry returns it verbatim", async (store) => {
      const entry = entryRow({
        tags: ["b", "a", "b"],
        facts: { version: "1.2.0", notes: { lines: [1, 2.5, -3] }, empty: null, ok: true },
        publishedAt: T - 1,
        firstSeenAt: T + 1,
        updatedAt: T + 2,
        version: 7,
        attempts: 3,
        wakeAt: T + 3,
        origin: { name: "openai/codex", icon: "/assets/icons/openai.png" },
        figure: "0.52.0",
        pulse: { values: [0, 12.5, 33.25, 100], at: T + 4 },
      });
      assert.equal(await store.insertEntry(entry), true);
      assert.deepStrictEqual(await store.getEntry(entry.id), entry);
    });

    it("round-trips a re-read request through updateEntry", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      const next = entryRow({
        revision: 2,
        version: 2,
        reread: {
          model: "commandcode/deepseek/deepseek-v4.1-flash",
          delivery: "send",
          requestedAt: T + 5,
          revision: 2,
        },
      });
      assert.equal(await store.updateEntry(next), true);
      assert.deepStrictEqual(await store.getEntry(entry.id), next);
      const cleared = { ...next, reread: null, version: 3 };
      assert.equal(await store.updateEntry(cleared), true);
      assert.deepStrictEqual(await store.getEntry(entry.id), cleared);
    });

    it("getEntry returns null for a missing id", async (store) => {
      assert.equal(await store.getEntry(fakeHash("missing")), null);
    });

    it("getEntries returns the rows of the ids it is given, each once, leaving out missing ones", async (store) => {
      const a = entryRow({ key: "a" });
      const b = entryRow({ key: "b" });
      await store.insertEntry(a);
      await store.insertEntry(b);
      await store.insertEntry(entryRow({ key: "c" }));
      const found = await store.getEntries([b.id, a.id, b.id, fakeHash("missing")]);
      assert.deepStrictEqual(
        found.toSorted((x, y) => x.id.localeCompare(y.id)),
        [a, b].toSorted((x, y) => x.id.localeCompare(y.id)),
      );
      assert.deepStrictEqual(await store.getEntries([]), []);
    });

    it("insertEntry leaves an existing row untouched", async (store) => {
      const first = entryRow({ title: "First" });
      await store.insertEntry(first);
      const second = entryRow({ title: "Second", status: "listed", listedAt: T, version: 2 });
      assert.equal(await store.insertEntry(second), false);
      assert.deepStrictEqual(await store.getEntry(first.id), first);
    });

    it("of concurrent inserts of one id exactly one writes", async (store) => {
      const results = await race((i) => store.insertEntry(entryRow({ title: `Racer ${i}` })));
      assert.equal(results.filter(Boolean).length, 1);
    });

    it("updateEntry replaces the row when the stored version is one below", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      const next = entryRow({ title: "Changed", revision: 2, version: 2, updatedAt: T + 10 });
      assert.equal(await store.updateEntry(next), true);
      assert.deepStrictEqual(await store.getEntry(entry.id), next);
    });

    it("updateEntry refuses a stale or skipped version and writes nothing", async (store) => {
      const entry = entryRow({ version: 3 });
      await store.insertEntry(entry);
      for (const version of [1, 3, 5]) {
        assert.equal(await store.updateEntry(entryRow({ title: "Lost", version })), false);
      }
      assert.deepStrictEqual(await store.getEntry(entry.id), entry);
    });

    it("updateEntry refuses a missing row and creates nothing", async (store) => {
      const next = entryRow({ version: 2 });
      assert.equal(await store.updateEntry(next), false);
      assert.equal(await store.getEntry(next.id), null);
    });

    it("of concurrent updates from one version exactly one wins", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      const results = await race((i) =>
        store.updateEntry(entryRow({ title: `Racer ${i}`, version: 2 })),
      );
      assert.equal(results.filter(Boolean).length, 1);
      const winner = results.indexOf(true);
      assert.equal((await store.getEntry(entry.id))?.title, `Racer ${winner}`);
    });
  });

  describe("setEntryPulse", () => {
    const pulse = { values: [3, 12.5, 99.75], at: T + 30 };

    it("sets only the pulse, verbatim, leaving version and updatedAt", async (store) => {
      const entry = entryRow({ version: 4, figure: "1.2", updatedAt: T + 1 });
      await store.insertEntry(entry);
      await store.setEntryPulse(entry.id, pulse);
      assert.deepStrictEqual(await store.getEntry(entry.id), { ...entry, pulse });
      const next = { values: [50], at: T + 60 };
      await store.setEntryPulse(entry.id, next);
      assert.deepStrictEqual(await store.getEntry(entry.id), { ...entry, pulse: next });
    });

    it("ignores a missing entry and creates nothing", async (store) => {
      const id = fakeHash("missing");
      await store.setEntryPulse(id, pulse);
      assert.equal(await store.getEntry(id), null);
    });

    it("never makes a compare-and-set read before it fail", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      const read = await store.getEntry(entry.id);
      assert.ok(read);
      await store.setEntryPulse(entry.id, pulse);
      const next = { ...read, title: "Changed", version: read.version + 1 };
      assert.equal(await store.updateEntry(next), true);
      assert.deepStrictEqual(await store.getEntry(entry.id), next);
    });

    it("keeps the claim and the pulse when they race", async (store) => {
      const entry = entryRow({ attempts: 1, version: 2 });
      await store.insertEntry(entry);
      const [claimed] = await Promise.all([
        store.claimEntryForReading(entry.id, { now: T + 5, until: T + 5 + LEASE }),
        store.setEntryPulse(entry.id, pulse),
      ]);
      assert.ok(claimed);
      assert.equal(claimed.version, 3);
      assert.deepStrictEqual(await store.getEntry(entry.id), {
        ...entry,
        status: "reading",
        attempts: 2,
        wakeAt: T + 5 + LEASE,
        updatedAt: T + 5,
        version: 3,
        pulse,
      });
    });

    it("keeps a claim working after a pulse, and a pulse after a claim", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      await store.setEntryPulse(entry.id, pulse);
      const claimed = await store.claimEntryForReading(entry.id, { now: T, until: T + LEASE });
      assert.deepStrictEqual(claimed?.pulse, pulse);
      const later = { values: [7], at: T + 90 };
      await store.setEntryPulse(entry.id, later);
      const stored = await store.getEntry(entry.id);
      assert.equal(stored?.status, "reading");
      assert.equal(stored.version, 2);
      assert.deepStrictEqual(stored.pulse, later);
    });

    it("of concurrent updates and pulses every update from one version still has one winner", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      const results = await race(async (i) => {
        await store.setEntryPulse(entry.id, { values: [i], at: T + i });
        return store.updateEntry(entryRow({ title: `Racer ${i}`, version: 2 }));
      });
      assert.equal(results.filter(Boolean).length, 1);
    });
  });

  describe("claimEntryForReading", () => {
    it("claims a queued entry, setting only the documented fields", async (store) => {
      const entry = entryRow({ attempts: 2, version: 4, wakeAt: null });
      await store.insertEntry(entry);
      const claimed = await store.claimEntryForReading(entry.id, {
        now: T + 5,
        until: T + 5 + LEASE,
      });
      const expected: Entry = {
        ...entry,
        status: "reading",
        attempts: 3,
        wakeAt: T + 5 + LEASE,
        updatedAt: T + 5,
        version: 5,
      };
      assert.deepStrictEqual(claimed, expected);
      assert.deepStrictEqual(await store.getEntry(entry.id), expected);
    });

    it("claims a queued entry whatever its wakeAt", async (store) => {
      const entry = entryRow({ wakeAt: T + 10 * LEASE });
      await store.insertEntry(entry);
      assert.notEqual(
        await store.claimEntryForReading(entry.id, { now: T, until: T + LEASE }),
        null,
      );
    });

    it("refuses a held lease and claims it again from the instant it expires", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      await store.claimEntryForReading(entry.id, { now: T, until: T + LEASE });
      const held = await store.claimEntryForReading(entry.id, {
        now: T + LEASE - 1,
        until: T + 2 * LEASE,
      });
      assert.equal(held, null);
      const again = await store.claimEntryForReading(entry.id, {
        now: T + LEASE,
        until: T + 2 * LEASE,
      });
      assert.ok(again);
      assert.equal(again.attempts, 2);
      assert.equal(again.version, 3);
      assert.equal(again.wakeAt, T + 2 * LEASE);
      assert.equal(again.updatedAt, T + LEASE);
    });

    it("refuses a missing entry and every other state", async (store) => {
      assert.equal(
        await store.claimEntryForReading(fakeHash("missing"), { now: T, until: T + LEASE }),
        null,
      );
      const others = [
        entryRow({ key: "listed", status: "listed", listedAt: T, wakeAt: T - 1 }),
        entryRow({ key: "discarded", status: "discarded", wakeAt: T - 1 }),
        entryRow({ key: "failed", status: "failed", wakeAt: T - 1 }),
        entryRow({ key: "reading-no-lease", status: "reading", wakeAt: null }),
      ];
      for (const entry of others) {
        await store.insertEntry(entry);
        assert.equal(
          await store.claimEntryForReading(entry.id, { now: T, until: T + LEASE }),
          null,
          entry.key,
        );
        assert.deepStrictEqual(await store.getEntry(entry.id), entry);
      }
    });

    it("of concurrent claims exactly one succeeds", async (store) => {
      const entry = entryRow();
      await store.insertEntry(entry);
      const results = await race(() =>
        store.claimEntryForReading(entry.id, { now: T, until: T + LEASE }),
      );
      assert.equal(results.filter((row) => row !== null).length, 1);
      assert.equal((await store.getEntry(entry.id))?.attempts, 1);
    });

    it("of concurrent claims on an expired lease exactly one succeeds", async (store) => {
      const entry = entryRow({ status: "reading", wakeAt: T, attempts: 1 });
      await store.insertEntry(entry);
      const results = await race(() =>
        store.claimEntryForReading(entry.id, { now: T + 1, until: T + LEASE }),
      );
      assert.equal(results.filter((row) => row !== null).length, 1);
      assert.equal((await store.getEntry(entry.id))?.attempts, 2);
    });
  });

  describe("listDueEntries", () => {
    it("lists one source's due entries in ascending wakeAt order, bounded", async (store) => {
      const rows = [
        entryRow({ key: "late", wakeAt: T }),
        entryRow({ key: "early", wakeAt: T - 30, status: "reading" }),
        entryRow({ key: "middle", wakeAt: T - 20, status: "listed", listedAt: T - 100 }),
        entryRow({ key: "future", wakeAt: T + 1 }),
        entryRow({ key: "never", wakeAt: null }),
        entryRow({ source: "beta", key: "other", wakeAt: T - 1000 }),
      ];
      for (const row of rows) await store.insertEntry(row);
      const due = await store.listDueEntries({ source: "alpha", now: T, limit: 10 });
      assert.deepStrictEqual(
        due.map((entry) => entry.key),
        ["early", "middle", "late"],
      );
      assert.deepStrictEqual(due[0], rows[1]);
      const bounded = await store.listDueEntries({ source: "alpha", now: T, limit: 2 });
      assert.deepStrictEqual(
        bounded.map((entry) => entry.key),
        ["early", "middle"],
      );
    });

    it("keeps another source's backlog out of the page", async (store) => {
      for (let i = 0; i < 5; i += 1) {
        await store.insertEntry(entryRow({ source: "beta", key: `b${i}`, wakeAt: T - 100 + i }));
      }
      await store.insertEntry(entryRow({ source: "alpha", key: "a", wakeAt: T }));
      const due = await store.listDueEntries({ source: "alpha", now: T, limit: 2 });
      assert.deepStrictEqual(
        due.map((entry) => entry.key),
        ["a"],
      );
      assert.equal((await store.listDueEntries({ source: "beta", now: T, limit: 3 })).length, 3);
    });

    it("returns nothing for a source with no due entries", async (store) => {
      assert.deepStrictEqual(await store.listDueEntries({ source: "alpha", now: T, limit: 5 }), []);
    });
  });

  describe("listTimeline", () => {
    it("orders by listedAt then id, both descending, whatever the status", async (store) => {
      const a = listed("a", T);
      const b = listed("b", T + 10, { status: "reading" });
      const c = listed("c", T);
      const d = listed("d", T - 10, { status: "discarded" });
      for (const row of [a, b, c, d, entryRow({ key: "unlisted" })]) await store.insertEntry(row);
      const page = await store.listTimeline({ limit: 10 });
      const tie = a.id > c.id ? [a, c] : [c, a];
      assert.deepStrictEqual(page.entries, [b, ...tie, d]);
      assert.equal(page.cursor, null);
    });

    it("pages to the end with no duplicate or missing entry", async (store) => {
      const rows: Entry[] = [];
      for (let i = 0; i < 7; i += 1) rows.push(listed(`e${i}`, T + Math.floor(i / 3)));
      for (const row of rows) await store.insertEntry(row);
      const expected = (await store.listTimeline({ limit: 100 })).entries.map((entry) => entry.id);
      assert.equal(expected.length, 7);

      for (const limit of [1, 2, 3, 7]) {
        const seen: string[] = [];
        let cursor: string | undefined;
        for (let pages = 0; pages < 20; pages += 1) {
          const page = await store.listTimeline(
            cursor === undefined ? { limit } : { limit, cursor },
          );
          seen.push(...page.entries.map((entry) => entry.id));
          if (page.cursor === null) break;
          assert.equal(page.entries.length, limit, "a page with a cursor is full");
          cursor = page.cursor;
        }
        assert.deepStrictEqual(seen, expected, `limit ${limit}`);
      }
    });

    it("gives a null cursor on a last page that is exactly full", async (store) => {
      for (let i = 0; i < 4; i += 1) await store.insertEntry(listed(`e${i}`, T + i));
      const first = await store.listTimeline({ limit: 2 });
      assert.notEqual(first.cursor, null);
      const second = await store.listTimeline({ limit: 2, cursor: first.cursor ?? "" });
      assert.equal(second.entries.length, 2);
      assert.equal(second.cursor, null);
    });

    it("continues after the last entry even when newer entries arrive", async (store) => {
      for (let i = 0; i < 4; i += 1) await store.insertEntry(listed(`e${i}`, T + i));
      const first = await store.listTimeline({ limit: 2 });
      await store.insertEntry(listed("newest", T + 100));
      const second = await store.listTimeline({ limit: 2, cursor: first.cursor ?? "" });
      assert.deepStrictEqual(
        [...first.entries, ...second.entries].map((entry) => entry.key),
        ["e3", "e2", "e1", "e0"],
      );
    });

    it("filters by source, through every page", async (store) => {
      for (let i = 0; i < 5; i += 1) {
        await store.insertEntry(listed(`a${i}`, T + i));
        await store.insertEntry(listed(`b${i}`, T + i, { source: "beta" }));
      }
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await store.listTimeline(
          cursor === undefined
            ? { source: "beta", limit: 2 }
            : { source: "beta", limit: 2, cursor },
        );
        keys.push(...page.entries.map((entry) => entry.key));
        cursor = page.cursor ?? undefined;
      } while (cursor !== undefined);
      assert.deepStrictEqual(keys, ["b4", "b3", "b2", "b1", "b0"]);
    });

    it("returns an empty last page when nothing is listed", async (store) => {
      await store.insertEntry(entryRow());
      assert.deepStrictEqual(await store.listTimeline({ limit: 5 }), { entries: [], cursor: null });
    });

    it("rejects a cursor it did not produce with invalid_data", async (store) => {
      await store.insertEntry(listed("a", T));
      for (const cursor of ["nope", "", "1:2:3", `${T}:not-an-id`]) {
        await assert.rejects(store.listTimeline({ limit: 1, cursor }), { code: "invalid_data" });
      }
    });
  });

  describe("readings", () => {
    it("putReading stores a reading verbatim, either kind", async (store) => {
      const document = readingRow({
        evidenceRef: fakeHash("evidence"),
        document: {
          headline: "H",
          summary: "S",
          blocks: [
            { kind: "points", title: "T", items: [{ text: "x", note: "n", label: "l" }] },
            { kind: "discussion", summary: "d", stances: [{ label: "a", text: "b" }] },
          ],
          links: { source: "https://example.com/s", discussion: "https://example.com/d" },
          attribution: "someone",
        },
      });
      const nothing = readingRow({
        id: fakeHash("nothing"),
        document: null,
        judgment: null,
        nothingReason: "empty",
        usage: null,
      });
      for (const reading of [document, nothing]) {
        assert.equal(await store.putReading(reading), true);
        assert.deepStrictEqual(await store.getReading(reading.id), reading);
      }
    });

    it("keeps the first reading stored under an id", async (store) => {
      const first = readingRow({ model: "first" });
      await store.putReading(first);
      assert.equal(await store.putReading(readingRow({ model: "second" })), false);
      assert.deepStrictEqual(await store.getReading(first.id), first);
    });

    it("of concurrent puts under one id exactly one stores", async (store) => {
      const results = await race((i) => store.putReading(readingRow({ model: `racer-${i}` })));
      assert.equal(results.filter(Boolean).length, 1);
      const winner = results.indexOf(true);
      assert.equal((await store.getReading(readingRow().id))?.model, `racer-${winner}`);
    });

    it("getReading returns null for a missing id", async (store) => {
      assert.equal(await store.getReading(fakeHash("missing")), null);
    });

    it("getReadings returns the readings of the ids it is given, each once, leaving out missing ones", async (store) => {
      const first = readingRow({ revision: 1 });
      const second = readingRow({ revision: 2 });
      await store.putReading(first);
      await store.putReading(second);
      await store.putReading(readingRow({ revision: 3 }));
      const found = await store.getReadings([second.id, first.id, second.id, fakeHash("missing")]);
      assert.deepStrictEqual(
        found.toSorted((x, y) => x.revision - y.revision),
        [first, second],
      );
      assert.deepStrictEqual(await store.getReadings([]), []);
    });
  });

  describe("verdicts", () => {
    it("appends with seq from 1 and lists in ascending seq", async (store) => {
      const first = verdictRow();
      const second = verdictRow({ outcome: "notify", tier: 3, reasons: ["relevance.high"] });
      assert.deepStrictEqual(await store.appendVerdict(first), { ...first, seq: 1 });
      assert.deepStrictEqual(await store.appendVerdict(second), { ...second, seq: 2 });
      assert.deepStrictEqual(await store.listVerdicts(first.entryId), [
        { ...first, seq: 1 },
        { ...second, seq: 2 },
      ]);
    });

    it("numbers each entry on its own", async (store) => {
      await store.appendVerdict(verdictRow());
      await store.appendVerdict(verdictRow());
      const other = verdictRow({ entryId: fakeHash("other") });
      assert.equal((await store.appendVerdict(other)).seq, 1);
    });

    it("gives concurrent appends distinct, gapless seq values", async (store) => {
      const entryId = fakeHash("busy");
      const appended = await race((i) =>
        store.appendVerdict(verdictRow({ entryId, reasons: [`racer.${i}`] })),
      );
      const seqs = appended.map((verdict) => verdict.seq).toSorted((a, b) => a - b);
      assert.deepStrictEqual(
        seqs,
        Array.from({ length: RACERS }, (_, i) => i + 1),
      );
      const stored = await store.listVerdicts(entryId);
      assert.deepStrictEqual(
        stored.map((verdict) => verdict.seq),
        seqs,
      );
      for (const verdict of appended) {
        assert.deepStrictEqual(
          stored.find((row) => row.seq === verdict.seq),
          verdict,
        );
      }
    });

    it("lists nothing for an entry without verdicts", async (store) => {
      assert.deepStrictEqual(await store.listVerdicts(fakeHash("none")), []);
    });
  });
}
