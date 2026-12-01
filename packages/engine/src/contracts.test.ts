import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import type { Deployment, Output } from "./output.ts";
import { verdictDraftSchema } from "./records.ts";
import { assertDistinctRoutes, routesFor } from "./routing.ts";
import { ruleVersion } from "./rule.ts";
import type { Source } from "./source.ts";
import { scriptedLlm } from "./testing/llm.ts";
import { testLocale } from "./testing/locale.ts";

// A source and a deployment written only against the contracts: if these stop compiling, the
// shapes have become harder to implement than intended.
const facts = z.object({ score: z.number() });
const judgment = z.object({ relevance: z.number() });
type Facts = z.infer<typeof facts>;
type Judgment = z.infer<typeof judgment>;

function example(thresholds: { readonly minScore: number }): Source<Facts, Judgment> {
  return {
    id: "example",
    pollEveryMinutes: 15,
    facts,
    judgment,
    rule: { id: "example", version: ruleVersion(1, thresholds) },
    title: { en: "Examples", ja: "例", "zh-CN": "示例" },
    async poll(ctx) {
      const { created } = await ctx.entries.propose({
        key: "1",
        url: "https://example.com/1",
        title: "One",
        publishedAt: null,
        tags: ["demo"],
        facts: { score: 200 },
        origin: { name: "Example", icon: "/assets/icons/example.svg" },
        figure: "1.0",
      });
      if (!created) {
        await ctx.entries.revise("1", { facts: { score: 250 }, figure: "1.1", reason: "score" });
      }
      await ctx.entries.pulse("1", { values: [10, 40, 35], at: ctx.now() });
    },
    read: () =>
      Promise.resolve({
        kind: "nothing",
        reason: "empty",
        inputHash: "0".repeat(64),
        promptHash: "0".repeat(64),
        model: "none",
        usage: null,
      }),
    decide: (input) => {
      if (input.facts.score < thresholds.minScore)
        return { outcome: "discard", reasons: ["score.low"] };
      return input.judgment.relevance >= 2
        ? { outcome: "notify", tier: 2, reasons: ["relevance.high"] }
        : { outcome: "timeline", reasons: ["relevance.low"] };
    },
    explain: ({ verdict, locale }) =>
      verdict.reasons.map((reason) => ({ label: locale.label("example.reason"), value: reason })),
    panels: { timeline: { render: () => Promise.resolve(null) } },
  };
}

const output: Output = { id: "discard", send: () => Promise.resolve({ providerMessageId: null }) };

test("a source and a deployment can be written against the contracts", () => {
  const source = example({ minScore: 100 });
  const deployment: Deployment = {
    locale: testLocale("en"),
    siteOrigin: "https://news.example.com",
    timeZone: "Asia/Tokyo",
    llm: () => scriptedLlm(),
    sources: [source],
    outputs: { news: output },
    routes: [{ from: "example", to: "news", minTier: 2, expiresAfterHours: 6 }],
  };
  assertDistinctRoutes(deployment.routes);
  assert.equal(routesFor({ source: "example", tags: [] }, deployment.routes).length, 1);
  assert.equal(source.rule.version, 'r1:{"minScore":100}');

  const input = { tags: ["demo"], publishedAt: null };
  const drafts = [
    source.decide({ ...input, facts: { score: 50 }, judgment: { relevance: 3 } }),
    source.decide({ ...input, facts: { score: 200 }, judgment: { relevance: 1 } }),
    source.decide({ ...input, facts: { score: 200 }, judgment: { relevance: 3 } }),
  ];
  assert.deepEqual(
    drafts.map((draft) => verdictDraftSchema.parse(draft).outcome),
    ["discard", "timeline", "notify"],
  );
});
