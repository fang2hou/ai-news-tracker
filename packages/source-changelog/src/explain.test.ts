import assert from "node:assert/strict";
import { test } from "node:test";

import type { LocaleId, Verdict } from "@tracker/engine";
import { fakeHash } from "@tracker/engine/testing";

import { explainRelease } from "./explain.ts";
import { EXPLAIN_LABELS, RELEASE_REASONS } from "./labels.ts";

function verdict(reasons: string[], inputs: Verdict["inputs"] = {}): Verdict {
  return {
    entryId: fakeHash("entry"),
    seq: 1,
    revision: 1,
    readingId: fakeHash("reading"),
    rule: { id: "changelog.release", version: "r1" },
    inputs,
    outcome: "notify",
    tier: 3,
    reasons,
    createdAt: 0,
  };
}

const explain = (id: LocaleId, given: Verdict) =>
  explainRelease({ verdict: given, locale: { id } });

test("a fresh release is explained by its reason and its impact, in each locale", () => {
  const fresh = verdict(["release.fresh", "impact.3"]);
  assert.deepEqual(explain("ja", fresh), [
    { label: "理由", value: "ウォッチ中ツールの新バージョン" },
    { label: "影響の大きさ", value: "3 / 3", meter: { value: 3, max: 3 } },
  ]);
  assert.deepEqual(explain("zh-CN", fresh), [
    { label: "原因", value: "关注的工具发布了新版本" },
    { label: "影响程度", value: "3 / 3", meter: { value: 3, max: 3 } },
  ]);
  assert.deepEqual(explain("en", verdict(["release.undated", "impact.0"])), [
    { label: "Reason", value: "A new version of a watched tool; the page gives no date" },
    { label: "Impact", value: "0 / 3", meter: { value: 0, max: 3 } },
  ]);
});

test("a stale release takes its impact from the inputs the rule read", () => {
  const stale = verdict(["release.stale"], { judgment: { impact: 2 }, facts: {} });
  assert.deepEqual(explain("ja", stale), [
    { label: "理由", value: "公開からしばらく経って見つかったリリース" },
    { label: "影響の大きさ", value: "2 / 3", meter: { value: 2, max: 3 } },
  ]);
});

test("reasons and inputs another rule stored are left out rather than failing", () => {
  assert.deepEqual(explain("en", verdict(["something.else"], { judgment: { impact: 9 } })), []);
  assert.deepEqual(explain("en", verdict([], null)), []);
});

test("every locale explains every reason", () => {
  for (const labels of Object.values(EXPLAIN_LABELS)) {
    for (const reason of RELEASE_REASONS) assert.ok(labels.reasons[reason].trim() !== "");
    assert.ok(labels.impactValue.includes("{impact}"));
  }
});
