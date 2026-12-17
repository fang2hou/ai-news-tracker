import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { composition } from "./composition.ts";
import { savedDraft, writeIssueArgs } from "./write-issue-args.ts";

const deployment = composition();

test("the local writer refuses to post a digest that has no output, such as the weekly report", () => {
  assert.equal(deployment.digests?.find((one) => one.id === "weekly")?.to, undefined);
  assert.throws(() => writeIssueArgs(["weekly", "2026-12-14", "--post"], deployment), {
    code: "invalid_config",
    message: /site only, so --post is refused/u,
  });
  assert.equal(writeIssueArgs(["weekly", "2026-12-14"], deployment).post, false);
});

test("the local writer may post a digest with an output to the test webhook", () => {
  const args = writeIssueArgs(["daily", "2026-12-16", "--post", "--out", "/tmp/x"], deployment);
  assert.equal(args.digest.id, "daily");
  assert.equal(args.post, true);
  assert.equal(args.out, "/tmp/x");
  assert.equal(args.periodKey, "2026-12-16");
});

test("the local writer names the digests it knows when it is called wrongly", () => {
  assert.throws(() => writeIssueArgs(["monthly", "2026-12-16"], deployment), {
    message: /<daily, weekly>/u,
  });
  assert.throws(() => writeIssueArgs(["daily", "not-a-day"], deployment), {
    code: "invalid_data",
  });
});

test("the local writer may resume from a saved draft and stop after a number of steps", () => {
  const args = writeIssueArgs(
    ["weekly", "2026-12-14", "--draft", "/tmp/weekly-2026-12-14.draft-1.json", "--steps", "1"],
    deployment,
  );
  assert.equal(args.draft, "/tmp/weekly-2026-12-14.draft-1.json");
  assert.equal(args.steps, 1);
  assert.equal(writeIssueArgs(["weekly", "2026-12-14"], deployment).steps, undefined);
  assert.throws(() => writeIssueArgs(["weekly", "2026-12-14", "--steps", "0"], deployment), {
    code: "invalid_data",
  });
});

test("a saved draft resumes only the digest and period it was written for", () => {
  const dir = mkdtempSync(join(tmpdir(), "write-issue-"));
  const path = join(dir, "weekly-2026-12-07.draft-2.json");
  writeFileSync(
    path,
    JSON.stringify({ digest: "weekly", period: "2026-12-07", step: 2, draft: { next: 1 } }),
  );
  const weekly = writeIssueArgs(["weekly", "2026-12-07"], deployment).digest;
  assert.deepStrictEqual(savedDraft(path, weekly, "2026-12-07"), {
    digest: "weekly",
    period: "2026-12-07",
    step: 2,
    draft: { next: 1 },
  });
  assert.throws(() => savedDraft(path, weekly, "2026-12-14"), {
    code: "invalid_config",
    message: /of weekly 2026-12-07, not weekly 2026-12-14/u,
  });
  const daily = writeIssueArgs(["daily", "2026-12-07"], deployment).digest;
  assert.throws(() => savedDraft(path, daily, "2026-12-07"), { code: "invalid_config" });
  const bare = join(dir, "bare.json");
  writeFileSync(bare, JSON.stringify({ next: 1 }));
  assert.throws(() => savedDraft(bare, weekly, "2026-12-07"), { code: "invalid_data" });
});
