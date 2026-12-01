import assert from "node:assert/strict";
import { test } from "node:test";

import type { Job } from "../records.ts";
import { manualClock } from "./clock.ts";
import { memoryQueue } from "./queue.ts";

const poll: Job = { kind: "poll", source: "alpha" };
const deliver: Job = { kind: "deliver", route: "alpha>news" };
const read: Job = { kind: "read", entry: "a".repeat(64) };

test("memoryQueue records every job with its delay and due time", async () => {
  const clock = manualClock(1000);
  const queue = memoryQueue(clock);
  await queue.send(poll);
  clock.advance(10);
  await queue.send(deliver, { delaySeconds: 2 });
  assert.deepStrictEqual(queue.sent, [
    { job: poll, delaySeconds: 0, sentAt: 1000, dueAt: 1000 },
    { job: deliver, delaySeconds: 2, sentAt: 1010, dueAt: 3010 },
  ]);
});

test("memoryQueue hands out due jobs once, earliest first, then in send order", async () => {
  const clock = manualClock(0);
  const queue = memoryQueue(clock);
  await queue.send(deliver, { delaySeconds: 5 });
  await queue.send(poll, { delaySeconds: 1 });
  await queue.send(read, { delaySeconds: 1 });
  assert.deepStrictEqual(queue.takeDue(999), []);
  assert.deepStrictEqual(queue.takeDue(1000), [poll, read]);
  assert.deepStrictEqual(queue.takeDue(1000), []);
  assert.deepStrictEqual(
    queue.pending().map((queued) => queued.job),
    [deliver],
  );
  assert.deepStrictEqual(queue.takeDue(10_000), [deliver]);
  assert.equal(queue.sent.length, 3);
});

test("memoryQueue rejects a malformed job", async () => {
  const queue = memoryQueue(manualClock(0));
  await assert.rejects(queue.send({ kind: "read", entry: "nope" }), { code: "invalid_data" });
  assert.equal(queue.sent.length, 0);
});
