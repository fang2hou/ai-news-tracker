import assert from "node:assert/strict";
import { test } from "node:test";

import { composition } from "./composition.ts";
import { writeIssueArgs } from "./write-issue-args.ts";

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
