import assert from "node:assert/strict";
import { test } from "node:test";

import { sourceStateContract } from "../testing/source-state-contract.ts";
import { compareKeys, memorySourceState } from "./source-state.ts";

sourceStateContract("memorySourceState", memorySourceState);

test("compareKeys orders by code point, not by UTF-16 code unit", () => {
  assert.ok(compareKeys("\uff5e", "\u{1f600}") < 0);
  assert.ok(compareKeys("a", "ab") < 0);
  assert.equal(compareKeys("same", "same"), 0);
  assert.ok(compareKeys("b", "a") > 0);
});
