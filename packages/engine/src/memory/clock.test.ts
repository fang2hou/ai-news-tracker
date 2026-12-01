import assert from "node:assert/strict";
import { test } from "node:test";

import { manualClock } from "./clock.ts";

test("manualClock moves only when told to", () => {
  const clock = manualClock(1000);
  assert.equal(clock.now(), 1000);
  assert.equal(clock.advance(500), 1500);
  assert.equal(clock.now(), 1500);
  clock.set(10);
  assert.equal(clock.now(), 10);
});
