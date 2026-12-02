import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { retryDelay } from "./runtime.ts";

const STEPS = [30_000, 120_000];
const HOUR = 3_600_000;
const asking = (retryAfterMs: Json) =>
  new AppError("rate_limited", "slow down", { details: { retryAfterMs } });

test("retryDelay takes the step for the attempt, the last one repeating", () => {
  const plain = new AppError("timeout", "slow");
  assert.deepEqual(
    [0, 1, 2, 9].map((attempts) => retryDelay(STEPS, attempts, plain)),
    [30_000, 30_000, 120_000, 120_000],
  );
});

test("retryDelay takes a longer asked delay as whole milliseconds, at most an hour", () => {
  assert.equal(retryDelay(STEPS, 1, asking(90_000)), 90_000);
  assert.equal(retryDelay(STEPS, 1, asking(90_000.5)), 90_001);
  assert.equal(retryDelay(STEPS, 1, asking(1e13)), HOUR);
  assert.equal(retryDelay(STEPS, 1, asking(Number.MAX_VALUE)), HOUR);
});

test("retryDelay ignores an asked delay that is shorter, negative or not a finite number", () => {
  for (const asked of [10, -5, Number.NaN, Number.POSITIVE_INFINITY, "60000", null]) {
    assert.equal(retryDelay(STEPS, 1, asking(asked)), 30_000);
  }
});
