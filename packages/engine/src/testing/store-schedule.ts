import assert from "node:assert/strict";
import { describe } from "node:test";

import type { Incident, PollSchedule } from "../records.ts";
import { RACERS, race } from "./concurrency.ts";
import type { StoreTest } from "./concurrency.ts";
import { TEST_EPOCH as T } from "./rows.ts";

const LEASE = 60_000;
const READ = { subject: "alpha", stage: "read" } as const;

export function scheduleContract(it: StoreTest): void {
  describe("poll schedule", () => {
    it("claimPoll creates a missing row as documented", async (store) => {
      const expected: PollSchedule = {
        source: "alpha",
        nextPollAt: T,
        claimedUntil: T + LEASE,
        lastPolledAt: null,
        consecutiveFailures: 0,
      };
      assert.deepStrictEqual(
        await store.claimPoll("alpha", { now: T, until: T + LEASE }),
        expected,
      );
      assert.deepStrictEqual(await store.getSchedule("alpha"), expected);
    });

    it("getSchedule returns null for a source never polled", async (store) => {
      assert.equal(await store.getSchedule("alpha"), null);
    });

    it("refuses a held slot until the instant its claim ends", async (store) => {
      await store.claimPoll("alpha", { now: T, until: T + LEASE });
      assert.equal(
        await store.claimPoll("alpha", { now: T + LEASE - 1, until: T + 2 * LEASE }),
        null,
      );
      assert.deepStrictEqual(
        await store.claimPoll("alpha", { now: T + LEASE, until: T + 2 * LEASE }),
        {
          source: "alpha",
          nextPollAt: T,
          claimedUntil: T + 2 * LEASE,
          lastPolledAt: null,
          consecutiveFailures: 0,
        },
      );
    });

    it("refuses a slot that is not due until the instant it is", async (store) => {
      await store.recordPoll("alpha", { ok: false, at: T, nextPollAt: T + 1000 });
      assert.equal(await store.claimPoll("alpha", { now: T + 999, until: T + LEASE }), null);
      assert.deepStrictEqual(await store.claimPoll("alpha", { now: T + 1000, until: T + LEASE }), {
        source: "alpha",
        nextPollAt: T + 1000,
        claimedUntil: T + LEASE,
        lastPolledAt: T,
        consecutiveFailures: 1,
      });
    });

    it("of overlapping claims on a new source exactly one succeeds", async (store) => {
      const claims = await race(() => store.claimPoll("alpha", { now: T, until: T + LEASE }));
      assert.equal(claims.filter((claim) => claim !== null).length, 1);
    });

    it("of overlapping claims on a due source exactly one succeeds", async (store) => {
      await store.recordPoll("alpha", { ok: true, at: T - 2000, nextPollAt: T - 1000 });
      const claims = await race(() => store.claimPoll("alpha", { now: T, until: T + LEASE }));
      assert.equal(claims.filter((claim) => claim !== null).length, 1);
    });

    it("keeps sources' slots independent", async (store) => {
      await store.claimPoll("alpha", { now: T, until: T + LEASE });
      assert.notEqual(await store.claimPoll("beta", { now: T, until: T + LEASE }), null);
    });

    it("recordPoll clears the claim and counts consecutive failures", async (store) => {
      await store.claimPoll("alpha", { now: T, until: T + LEASE });
      await store.recordPoll("alpha", { ok: false, at: T + 1, nextPollAt: T + 100 });
      await store.recordPoll("alpha", { ok: false, at: T + 2, nextPollAt: T + 200 });
      assert.deepStrictEqual(await store.getSchedule("alpha"), {
        source: "alpha",
        nextPollAt: T + 200,
        claimedUntil: null,
        lastPolledAt: T + 2,
        consecutiveFailures: 2,
      });
      await store.recordPoll("alpha", { ok: true, at: T + 3, nextPollAt: T + 300 });
      assert.deepStrictEqual(await store.getSchedule("alpha"), {
        source: "alpha",
        nextPollAt: T + 300,
        claimedUntil: null,
        lastPolledAt: T + 3,
        consecutiveFailures: 0,
      });
    });

    it("recordPoll creates a missing row", async (store) => {
      await store.recordPoll("alpha", { ok: false, at: T, nextPollAt: T + 100 });
      assert.deepStrictEqual(await store.getSchedule("alpha"), {
        source: "alpha",
        nextPollAt: T + 100,
        claimedUntil: null,
        lastPolledAt: T,
        consecutiveFailures: 1,
      });
    });
  });

  describe("incidents", () => {
    it("opens an incident on the first failure and counts repeats", async (store) => {
      const first = await store.recordFailure(READ, { at: T, code: "timeout", message: "slow" });
      const opened: Incident = {
        subject: "alpha",
        stage: "read",
        openedAt: T,
        lastFailedAt: T,
        failures: 1,
        lastErrorCode: "timeout",
        lastMessage: "slow",
        announcedAt: null,
      };
      assert.deepStrictEqual(first, { incident: opened, opened: true });

      const repeat = await store.recordFailure(READ, { at: T + 5, code: "internal", message: "" });
      const repeated: Incident = {
        ...opened,
        lastFailedAt: T + 5,
        failures: 2,
        lastErrorCode: "internal",
        lastMessage: "",
      };
      assert.deepStrictEqual(repeat, { incident: repeated, opened: false });
      assert.deepStrictEqual(await store.listOpenIncidents(), [repeated]);
    });

    it("clears the open incident once and opens a new one after", async (store) => {
      await store.recordFailure(READ, { at: T, code: "timeout", message: "a" });
      const second = await store.recordFailure(READ, { at: T + 1, code: "timeout", message: "b" });
      assert.deepStrictEqual(await store.recordSuccess(READ), second.incident);
      assert.equal(await store.recordSuccess(READ), null);
      assert.deepStrictEqual(await store.listOpenIncidents(), []);
      const again = await store.recordFailure(READ, { at: T + 9, code: "timeout", message: "c" });
      assert.equal(again.opened, true);
      assert.equal(again.incident.failures, 1);
      assert.equal(again.incident.openedAt, T + 9);
    });

    it("keeps each subject and stage apart and lists by openedAt", async (store) => {
      await store.recordFailure(
        { subject: "beta", stage: "poll" },
        { at: T + 2, code: "timeout", message: "" },
      );
      await store.recordFailure(READ, { at: T + 3, code: "timeout", message: "" });
      await store.recordFailure(
        { subject: "alpha", stage: "poll" },
        { at: T + 1, code: "timeout", message: "" },
      );
      await store.recordFailure(
        { subject: "alpha", stage: "deliver" },
        { at: T + 4, code: "timeout", message: "" },
      );
      assert.equal(
        (await store.recordSuccess({ subject: "alpha", stage: "deliver" }))?.stage,
        "deliver",
      );
      const open = await store.listOpenIncidents();
      assert.deepStrictEqual(
        open.map((incident) => [incident.subject, incident.stage]),
        [
          ["alpha", "poll"],
          ["beta", "poll"],
          ["alpha", "read"],
        ],
      );
    });

    it("breaks ties in openedAt by subject, then stage", async (store) => {
      for (const key of [
        { subject: "news", stage: "deliver" },
        { subject: "beta", stage: "poll" },
        { subject: "alpha", stage: "read" },
        { subject: "alpha", stage: "deliver" },
      ] as const) {
        await store.recordFailure(key, { at: T, code: "timeout", message: "" });
      }
      assert.deepStrictEqual(
        (await store.listOpenIncidents()).map((incident) => [incident.subject, incident.stage]),
        [
          ["alpha", "deliver"],
          ["alpha", "read"],
          ["beta", "poll"],
          ["news", "deliver"],
        ],
      );
    });

    it("of concurrent first failures exactly one sees opened", async (store) => {
      const results = await race((i) =>
        store.recordFailure(READ, { at: T + i, code: "timeout", message: `${i}` }),
      );
      assert.equal(results.filter((result) => result.opened).length, 1);
      const open = await store.listOpenIncidents();
      assert.equal(open.length, 1);
      assert.equal(open[0]?.failures, RACERS);
    });

    it("of concurrent successes at most one gets the incident", async (store) => {
      await store.recordFailure(READ, { at: T, code: "timeout", message: "" });
      const results = await race(() => store.recordSuccess(READ));
      assert.equal(results.filter((incident) => incident !== null).length, 1);
    });

    it("marks the open incident announced once, and later failures keep the mark", async (store) => {
      await store.recordFailure(READ, { at: T, code: "timeout", message: "a" });
      assert.equal(await store.markIncidentAnnounced(READ, { openedAt: T, at: T + 5 }), true);
      assert.equal(await store.markIncidentAnnounced(READ, { openedAt: T, at: T + 6 }), false);
      const repeat = await store.recordFailure(READ, { at: T + 7, code: "timeout", message: "b" });
      assert.equal(repeat.incident.announcedAt, T + 5);
      assert.equal(repeat.incident.failures, 2);
      assert.deepStrictEqual(await store.listOpenIncidents(), [repeat.incident]);
      assert.deepStrictEqual(await store.recordSuccess(READ), repeat.incident);
    });

    it("refuses to mark a missing incident, another stage's or a different one", async (store) => {
      assert.equal(await store.markIncidentAnnounced(READ, { openedAt: T, at: T }), false);
      assert.deepStrictEqual(await store.listOpenIncidents(), []);
      await store.recordFailure(READ, { at: T, code: "timeout", message: "" });
      const poll = { subject: "alpha", stage: "poll" } as const;
      assert.equal(await store.markIncidentAnnounced(poll, { openedAt: T, at: T + 1 }), false);
      assert.equal(await store.markIncidentAnnounced(READ, { openedAt: T - 1, at: T + 1 }), false);
      assert.deepStrictEqual(
        (await store.listOpenIncidents()).map((incident) => incident.announcedAt),
        [null],
      );
    });

    it("opens a cleared incident again unannounced", async (store) => {
      await store.recordFailure(READ, { at: T, code: "timeout", message: "" });
      await store.markIncidentAnnounced(READ, { openedAt: T, at: T + 1 });
      await store.recordSuccess(READ);
      const again = await store.recordFailure(READ, { at: T + 9, code: "timeout", message: "" });
      assert.equal(again.opened, true);
      assert.equal(again.incident.announcedAt, null);
      assert.equal(await store.markIncidentAnnounced(READ, { openedAt: T, at: T + 10 }), false);
      assert.equal(await store.markIncidentAnnounced(READ, { openedAt: T + 9, at: T + 10 }), true);
    });

    it("of concurrent marks exactly one wins", async (store) => {
      await store.recordFailure(READ, { at: T, code: "timeout", message: "" });
      const results = await race((i) =>
        store.markIncidentAnnounced(READ, { openedAt: T, at: T + 1 + i }),
      );
      assert.equal(results.filter(Boolean).length, 1);
    });
  });
}
