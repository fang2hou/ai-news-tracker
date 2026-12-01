import assert from "node:assert/strict";
import { test } from "node:test";

import { ruleVersion } from "./rule.ts";

test("writes the revision and the thresholds in full", () => {
  assert.equal(ruleVersion(3, { minScore: 120, top: 30 }), 'r3:{"minScore":120,"top":30}');
  assert.equal(ruleVersion(1, {}), "r1:{}");
  assert.equal(ruleVersion(1, null), "r1:null");
});

test("does not depend on key order, at any depth", () => {
  assert.equal(
    ruleVersion(2, { b: { y: [1, { q: 1, p: 2 }], x: "s" }, a: true }),
    ruleVersion(2, { a: true, b: { x: "s", y: [1, { p: 2, q: 1 }] } }),
  );
});

test("changes with the revision, a threshold or array order", () => {
  const base = ruleVersion(1, { minScore: 120, tiers: [1, 2] });
  assert.notEqual(base, ruleVersion(2, { minScore: 120, tiers: [1, 2] }));
  assert.notEqual(base, ruleVersion(1, { minScore: 121, tiers: [1, 2] }));
  assert.notEqual(base, ruleVersion(1, { minScore: 120, tiers: [2, 1] }));
});
