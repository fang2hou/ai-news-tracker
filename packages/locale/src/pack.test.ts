import assert from "node:assert/strict";
import { test } from "node:test";

import type { Tier } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

import type { MessageKey } from "./catalog.ts";
import { pack } from "./pack.ts";

test("a pack carries its id and the writing rules as one prompt text", () => {
  for (const id of ["zh-CN", "ja", "en"] as const) {
    const p = pack(id);
    assert.equal(p.id, id);
    assert.equal(p.writingRules, p.label("writing.rules"));
  }
  assert.equal(pack("en").writingRules.split("\n").length, 3);
  assert.equal(pack("zh-CN").writingRules.split("\n").length, 5);
  assert.equal(pack("ja").writingRules.split("\n").length, 5);
});

test("labels come from the pack's own language", () => {
  assert.equal(pack("zh-CN").label("site.nav.timeline"), "时间线");
  assert.equal(pack("ja").label("site.nav.timeline"), "タイムライン");
  assert.equal(pack("en").label("site.nav.timeline"), "Timeline");
});

test("fills placeholders in each language's own word order", () => {
  assert.equal(
    pack("zh-CN").label("site.status.failingSince", { time: "3 小时前" }),
    "自 3 小时前 起持续失败",
  );
  assert.equal(
    pack("ja").label("site.status.failingSince", { time: "3時間前" }),
    "3時間前から失敗が続いています",
  );
  assert.equal(
    pack("en").label("site.status.failingSince", { time: "3 hours ago" }),
    "Failing since 3 hours ago",
  );
});

test("an unknown key or a missing variable throws an AppError", () => {
  const p = pack("en");
  assert.throws(() => p.label("site.nope" as MessageKey), AppError);
  assert.throws(() => p.label("site.status.failingSince"), AppError);
});

test("tier labels are typed by the engine's Tier and ordered upward", () => {
  const tiers: readonly Tier[] = [1, 2, 3];
  for (const id of ["zh-CN", "ja", "en"] as const) {
    const labels = tiers.map((tier) => pack(id).label(`site.tier.${tier}`));
    assert.equal(new Set(labels).size, 3);
  }
  assert.equal(pack("en").label("site.tier.3"), "Must read");
});

test("the typed key rejects a key that is not in the catalog", () => {
  const en = pack("en");
  // @ts-expect-error not a catalog key
  assert.throws(() => en.label("site.unknown"), AppError);
});
