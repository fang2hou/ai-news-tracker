import assert from "node:assert/strict";
import { test } from "node:test";

import { RUBRIC_DIMENSIONS } from "@tracker/editorial";
import { reasonSchema, verdictDraftSchema } from "@tracker/engine";
import type { VerdictDraft } from "@tracker/engine";
import { pack } from "@tracker/locale";

import { parseConfig } from "./config.ts";
import { decideSubmission, submissionRule } from "./decide.ts";
import { explainSubmission } from "./explain.ts";
import type { Judgment } from "./judgment.ts";

const why = (name: string): string => `Because of its ${name}.`;

function judged(fit: number, impact: number, substance: number, evidence: number): Judgment {
  return {
    fit: { score: fit, why: why("fit") },
    impact: { score: impact, why: why("impact") },
    substance: { score: substance, why: why("substance") },
    evidence: { score: evidence, why: why("evidence") },
  };
}

const config = parseConfig({ access: "identity" });

function decide(judgment: Judgment, minImportance = config.minImportance): VerdictDraft {
  const draft = decideSubmission(
    { minImportance },
    { facts: { note: null, submitter: null }, tags: [], publishedAt: null, judgment },
  );
  verdictDraftSchema.parse(draft);
  for (const reason of draft.reasons) reasonSchema.parse(reason);
  return draft;
}

test("the predecessor's gate: below importance 3 is declined and names its weakest dimension", () => {
  assert.equal(config.minImportance, 3);
  assert.deepEqual(decide(judged(1, 0, 1, 2)), {
    outcome: "discard",
    reasons: ["importance.1", "gate.below_floor", "weakest.impact"],
  });
  assert.deepEqual(decide(judged(2, 2, 1, 2)), {
    outcome: "discard",
    reasons: ["importance.2", "gate.below_floor", "weakest.substance"],
  });
  // A tie goes to the earlier dimension.
  assert.deepEqual(decide(judged(1, 1, 1, 1)).reasons.at(-1), "weakest.fit");
});

test("no fit for the readers is declined whatever the floor", () => {
  assert.deepEqual(decide(judged(0, 3, 3, 3), 1), {
    outcome: "discard",
    reasons: ["importance.1", "gate.unrelated", "weakest.fit"],
  });
});

test("at or above the floor a submission is sent at the predecessor's tier for its importance", () => {
  const cases: readonly [Judgment, number, number][] = [
    [judged(2, 2, 2, 2), 3, 2],
    [judged(2, 3, 2, 2), 4, 3],
    [judged(3, 3, 3, 3), 5, 3],
  ];
  for (const [judgment, importance, tier] of cases) {
    assert.deepEqual(decide(judgment), {
      outcome: "notify",
      tier,
      reasons: [`importance.${importance}`, "gate.passed"],
    });
  }
  assert.deepEqual(decide(judged(2, 1, 1, 2), 1), {
    outcome: "notify",
    tier: 1,
    reasons: ["importance.1", "gate.passed"],
  });
});

test("the rule version carries the floor", () => {
  assert.equal(submissionRule(config).id, "submissions.gate");
  assert.equal(submissionRule(config).version, submissionRule({ minImportance: 3 }).version);
  assert.notEqual(submissionRule(config).version, submissionRule({ minImportance: 4 }).version);
});

test("explain shows the editorial score and each dimension with its reason, in each locale", () => {
  const verdict = {
    entryId: "0".repeat(64),
    seq: 1,
    revision: 1,
    readingId: "1".repeat(64),
    rule: submissionRule(config),
    inputs: {
      facts: { note: null, submitter: null },
      tags: [],
      publishedAt: null,
      judgment: judged(1, 0, 1, 2),
    },
    outcome: "discard" as const,
    tier: null,
    reasons: ["importance.1", "gate.below_floor", "weakest.impact"],
    createdAt: 0,
  };
  assert.deepEqual(explainSubmission({ verdict, locale: pack("ja") }), [
    { label: "内容の評価", value: "1 / 5", meter: { value: 1, max: 5 } },
    { label: "テーマとの関連", value: "1 / 3・Because of its fit." },
    { label: "開発への影響", value: "0 / 3・Because of its impact." },
    { label: "内容の濃さ", value: "1 / 3・Because of its substance." },
    { label: "根拠の確かさ", value: "2 / 3・Because of its evidence." },
  ]);
  for (const locale of ["en", "zh-CN"] as const) {
    const rows = explainSubmission({ verdict, locale: pack(locale) });
    assert.equal(rows.length, 1 + RUBRIC_DIMENSIONS.length);
    assert.ok(rows.every((row) => row.label !== "" && row.value !== ""));
  }
  assert.deepEqual(
    explainSubmission({ verdict: { ...verdict, inputs: { reason: "x" } }, locale: pack("en") }),
    [],
  );
});

test("an invalid configuration fails at startup", () => {
  for (const options of [
    {},
    { access: "passphrase" },
    { access: { passphraseSecret: "lower-case" } },
    { access: "identity", minImportance: 0 },
    { access: "identity", minImportance: 6 },
    { access: "identity", unknown: true },
  ]) {
    assert.throws(
      () => parseConfig(options as never),
      { code: "invalid_config" },
      JSON.stringify(options),
    );
  }
  assert.deepEqual(parseConfig({ access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" } }).access, {
    passphraseSecret: "SUBMISSIONS_PASSPHRASE",
  });
});
