import assert from "node:assert/strict";
import { test } from "node:test";

import { outcomeRank, promotes } from "./outcome.ts";

test("outcomes rank discard, timeline, notify", () => {
  assert.ok(outcomeRank("discard") < outcomeRank("timeline"));
  assert.ok(outcomeRank("timeline") < outcomeRank("notify"));
});

test("the first verdict always applies", () => {
  assert.ok(promotes({ outcome: null, tier: null }, { outcome: "discard", tier: null }));
  assert.ok(promotes({ outcome: null, tier: null }, { outcome: "notify", tier: 1 }));
});

test("an outcome only moves up", () => {
  const timeline = { outcome: "timeline", tier: null } as const;
  const discard = { outcome: "discard", tier: null } as const;
  const notify1 = { outcome: "notify", tier: 1 } as const;
  assert.ok(promotes(discard, timeline));
  assert.ok(promotes(timeline, notify1));
  assert.ok(promotes(discard, notify1));
  assert.ok(!promotes(timeline, discard));
  assert.ok(!promotes(notify1, timeline));
  assert.ok(!promotes(timeline, timeline));
  assert.ok(!promotes(discard, discard));
});

test("within notify only a higher tier promotes", () => {
  assert.ok(promotes({ outcome: "notify", tier: 1 }, { outcome: "notify", tier: 3 }));
  assert.ok(!promotes({ outcome: "notify", tier: 2 }, { outcome: "notify", tier: 2 }));
  assert.ok(!promotes({ outcome: "notify", tier: 3 }, { outcome: "notify", tier: 1 }));
});
