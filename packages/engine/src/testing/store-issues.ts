import assert from "node:assert/strict";
import { describe } from "node:test";

import type { Issue } from "../digest.ts";
import { race } from "./concurrency.ts";
import type { StoreTest } from "./concurrency.ts";
import { TEST_EPOCH as T, issueBodyRow, issueRow } from "./rows.ts";

const MINUTE = 60_000;

function written(overrides: Partial<Issue> = {}): Issue {
  return issueRow({
    state: "written",
    body: issueBodyRow(),
    wakeAt: null,
    writtenAt: T,
    itemCount: 3,
    ...overrides,
  });
}

export function issueContract(it: StoreTest): void {
  describe("issues", () => {
    it("insertIssue writes once and getIssue returns the row as written", async (store) => {
      const issue = issueRow();
      assert.equal(await store.insertIssue(issue), true);
      assert.equal(await store.insertIssue({ ...issue, attempts: 3 }), false);
      assert.deepStrictEqual(await store.getIssue(issue.id), issue);
      assert.equal(await store.getIssue("daily:2026-01-02"), null);
    });

    it("round-trips an issue being written with its draft", async (store) => {
      const issue = issueRow({ state: "writing", attempts: 1, draftRef: "d".repeat(64) });
      await store.insertIssue(issue);
      assert.deepStrictEqual(await store.getIssue(issue.id), issue);
      await assert.rejects(
        store.insertIssue(written({ period: "2026-01-09", draftRef: "d".repeat(64) })),
        { code: "invalid_data" },
      );
    });

    it("round-trips a written and sent issue with every field set", async (store) => {
      const issue = written({
        model: "provider/model",
        promptHash: "a".repeat(64),
        inputHash: "b".repeat(64),
        evidenceRef: "c".repeat(64),
        usage: { inputTokens: 10, outputTokens: 5 },
        lastErrorCode: "timeout",
        sendState: "sent",
        sendAttempts: 2,
        providerMessageId: "123",
        sendErrorCode: "rate_limited",
      });
      await store.insertIssue(issue);
      assert.deepStrictEqual(await store.getIssue(issue.id), issue);
    });

    it("insertIssue rejects a row that breaks the schema", async (store) => {
      await assert.rejects(store.insertIssue(issueRow({ id: "daily:2026-02-01" })), {
        code: "invalid_data",
      });
      await assert.rejects(store.insertIssue(issueRow({ state: "written" })), {
        code: "invalid_data",
      });
    });

    it("updateIssue writes only on the next version", async (store) => {
      const issue = issueRow();
      await store.insertIssue(issue);
      assert.equal(await store.updateIssue({ ...issue, attempts: 1, version: 1 }), false);
      assert.equal(await store.updateIssue({ ...issue, attempts: 1, version: 3 }), false);
      const next = { ...issue, state: "writing" as const, attempts: 1, version: 2 };
      assert.equal(await store.updateIssue(next), true);
      assert.deepStrictEqual(await store.getIssue(issue.id), next);
      assert.equal(await store.updateIssue(issueRow({ period: "2026-01-05", version: 2 })), false);
    });

    it("of concurrent updates to one version exactly one wins", async (store) => {
      const issue = issueRow();
      await store.insertIssue(issue);
      const results = await race((index) =>
        store.updateIssue({ ...issue, attempts: index + 1, version: 2 }),
      );
      assert.equal(results.filter(Boolean).length, 1);
    });

    it("listDueIssues returns issues due by now, soonest first, up to the limit", async (store) => {
      await store.insertIssue(issueRow({ period: "2026-01-01", wakeAt: T + 2 * MINUTE }));
      await store.insertIssue(issueRow({ period: "2026-01-02", wakeAt: T }));
      await store.insertIssue(issueRow({ period: "2026-01-03", wakeAt: T + 9 * MINUTE }));
      await store.insertIssue(written({ period: "2026-01-04" }));
      const due = await store.listDueIssues({ now: T + 2 * MINUTE, limit: 10 });
      assert.deepStrictEqual(
        due.map((issue) => issue.period),
        ["2026-01-02", "2026-01-01"],
      );
      const first = await store.listDueIssues({ now: T + 2 * MINUTE, limit: 1 });
      assert.deepStrictEqual(
        first.map((issue) => issue.period),
        ["2026-01-02"],
      );
    });

    it("listIssues returns one digest's published issues, newest period first", async (store) => {
      await store.insertIssue(written({ period: "2026-01-01" }));
      await store.insertIssue(written({ period: "2026-01-03" }));
      await store.insertIssue(written({ period: "2026-01-02" }));
      await store.insertIssue(written({ period: "2026-01-04", publishAt: T + 60 * MINUTE }));
      await store.insertIssue(issueRow({ period: "2026-01-05" }));
      await store.insertIssue(
        issueRow({ period: "2026-01-06", state: "skipped", skippedReason: "quiet", wakeAt: null }),
      );
      await store.insertIssue(written({ digest: "weekly", period: "2026-01-05" }));
      const now = T + 30 * MINUTE;
      const periods = async (query: { limit: number; before?: string }) =>
        (await store.listIssues({ digest: "daily", now, ...query })).map((issue) => issue.period);
      assert.deepStrictEqual(await periods({ limit: 10 }), [
        "2026-01-03",
        "2026-01-02",
        "2026-01-01",
      ]);
      assert.deepStrictEqual(await periods({ limit: 2 }), ["2026-01-03", "2026-01-02"]);
      assert.deepStrictEqual(await periods({ limit: 10, before: "2026-01-03" }), [
        "2026-01-02",
        "2026-01-01",
      ]);
      assert.deepStrictEqual(await periods({ limit: 10, before: "2026-01-01" }), []);
    });
  });
}
