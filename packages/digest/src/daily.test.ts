import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DigestContext, DigestItem, Tier } from "@tracker/engine";
import { memoryBlobs } from "@tracker/engine/memory";
import {
  TEST_EPOCH,
  documentRow,
  entryRow,
  recordingLogger,
  scriptedLlm,
  testLocale,
} from "@tracker/engine/testing";
import type { ScriptedLlm } from "@tracker/engine/testing";

import { daily, dailyPrompt, responseSchema, systemPrompt } from "./daily.ts";
import { offlineIssue } from "./offline.ts";
import { readingLength } from "./terms.ts";

const WINDOW = { key: "2026-01-01", windowStart: TEST_EPOCH - 86_400_000, windowEnd: TEST_EPOCH };

function item(
  key: string,
  tier: Tier | null,
  extra: { delivered?: boolean; listedAt?: number; headline?: string } = {},
): DigestItem {
  return {
    entry: entryRow({
      key,
      tier,
      outcome: tier === null ? "timeline" : "notify",
      status: "listed",
      listedAt: extra.listedAt ?? TEST_EPOCH - 3_600_000,
    }),
    document: documentRow({
      headline: extra.headline ?? `Headline ${key}`,
      summary: `Summary ${key}.`,
      blocks: [
        {
          kind: "points",
          items: [
            { text: `Point one of ${key}`, note: `Why one of ${key} matters` },
            { text: `Point two of ${key}` },
          ],
        },
        { kind: "discussion", summary: `Commenters on ${key} disagree.`, stances: [] },
      ],
    }),
    evidenceRef: null,
    delivered: extra.delivered ?? false,
    release: false,
  };
}

function context(llm: ScriptedLlm, locale = testLocale("zh-CN")): DigestContext {
  return {
    now: () => TEST_EPOCH,
    deadline: TEST_EPOCH + 600_000,
    log: recordingLogger(),
    locale,
    timeZone: "Asia/Tokyo",
    blobs: memoryBlobs(),
    llm,
    lastAttempt: false,
    original: async () => null,
    window: async () => [],
  };
}

const brief = daily({ to: "news", closesAt: "07:30", publishAfterMinutes: 30, staleAfterHours: 4 });

describe("daily brief", () => {
  test("the digest closes at 07:30, comes out at 08:00 and is sent to its output", () => {
    assert.equal(brief.id, "daily");
    assert.equal(brief.to, "news");
    assert.deepStrictEqual(brief.schedule, {
      every: "day",
      closesAt: "07:30",
      writeAfterMinutes: 0,
      publishAfterMinutes: 30,
      staleAfterHours: 4,
    });
    assert.equal(brief.title["zh-CN"], "日报");
  });

  test("items go to the model weightiest first: tier, then sent, then newest", () => {
    const items = [
      item("old-two", 2, { listedAt: TEST_EPOCH - 9_000_000 }),
      item("listed", null),
      item("three", 3),
      item("new-two", 2, { listedAt: TEST_EPOCH - 1_000 }),
      item("sent-two", 2, { delivered: true, listedAt: TEST_EPOCH - 9_500_000 }),
    ];
    const { ordered, prompt } = dailyPrompt({ window: WINDOW, draft: null, items });
    assert.deepStrictEqual(
      ordered.map((one) => one.entry.key),
      ["three", "sent-two", "new-two", "old-two", "listed"],
    );
    const parsed = JSON.parse(prompt) as {
      digest: string;
      must_cover: number[];
      items: Record<string, unknown>[];
    };
    assert.equal(parsed.digest, "daily");
    assert.deepStrictEqual(parsed.must_cover, [1]);
    assert.deepStrictEqual(parsed.items[0], {
      n: 1,
      importance: 3,
      sent: false,
      origin: "Origin alpha",
      headline: "Headline three",
      summary: "Summary three.",
      points: [
        { point: "Point one of three", inference: "Why one of three matters" },
        { point: "Point two of three" },
      ],
      discussion: "Commenters on three disagree.",
    });
    assert.equal(parsed.items[4]?.["importance"], 0);
  });

  test("past forty items the rest are given by headline alone", () => {
    const items = Array.from({ length: 45 }, (_, index) => item(`k${index}`, 1));
    const parsed = JSON.parse(dailyPrompt({ window: WINDOW, draft: null, items }).prompt) as {
      items: Record<string, unknown>[];
    };
    assert.ok("summary" in (parsed.items[39] ?? {}));
    assert.deepStrictEqual(Object.keys(parsed.items[40] ?? {}).toSorted(), [
      "headline",
      "importance",
      "n",
      "origin",
      "sent",
    ]);
  });

  test("a window of untiered entries is quiet: nothing, without a model call", async () => {
    const llm = scriptedLlm();
    const outcome = await brief.write(context(llm), {
      window: WINDOW,
      draft: null,
      items: [item("a", null), item("b", null)],
    });
    assert.deepStrictEqual(outcome, { kind: "nothing", reason: "quiet_window" });
    assert.equal(llm.requests.length, 0);
  });

  test("an empty answer on a day of minor items is a quiet day: nothing is published", async () => {
    const llm = scriptedLlm().answer("deep", { headline: "", sections: [] });
    const outcome = await brief.write(context(llm), {
      window: WINDOW,
      draft: null,
      items: [item("a", 1), item("b", null)],
    });
    assert.deepStrictEqual(outcome, { kind: "nothing", reason: "quiet_window" });
  });

  test("an empty answer on a day with news is a model slip, written again", async () => {
    for (const tier of [2, 3] as const) {
      const llm = scriptedLlm().answer("deep", { headline: " ", sections: [] });
      await assert.rejects(
        brief.write(context(llm), {
          window: WINDOW,
          draft: null,
          items: [item("a", 1), item("b", tier)],
        }),
        { code: "invalid_response" },
      );
    }
  });

  test("a headline without a section is a model slip, written again, even on a quiet day", async () => {
    const llm = scriptedLlm().answer("deep", { headline: "Claude Code 2.1 发布", sections: [] });
    await assert.rejects(
      brief.write(context(llm), { window: WINDOW, draft: null, items: [item("a", 1)] }),
      {
        code: "invalid_response",
      },
    );
  });

  test("the answer becomes the body: cleaned prose and refs to the numbered items", async () => {
    const items = [
      item("two", 2, { headline: `A ${"very ".repeat(20)}long headline` }),
      item("three", 3),
    ];
    const llm = scriptedLlm().answer(
      "deep",
      {
        headline: "Claude Code 默认开启 `auto` 模式",
        sections: [
          {
            heading: "**编码代理**",
            text: "Claude Code 2.1 把 `auto` 设为默认 https://example.com 。",
            items: [1, 2, 2, 9],
          },
          { heading: "空", text: "[1]", items: [1] },
        ],
      },
      { model: "commandcode/test", usage: { inputTokens: 9, outputTokens: 3 } },
    );
    const outcome = await brief.write(context(llm), { window: WINDOW, draft: null, items });
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.equal(outcome.model, "commandcode/test");
    assert.deepStrictEqual(outcome.body.sections, [
      {
        heading: "编码代理",
        paragraphs: [
          {
            text: "Claude Code 2.1 把 `auto` 设为默认。",
            refs: [
              { entry: items[1]?.entry.id, label: "Headline three" },
              {
                entry: items[0]?.entry.id,
                label: "A very very very very very very very very very…",
              },
            ],
          },
        ],
      },
    ]);
    assert.equal(outcome.body.headline, "Claude Code 默认开启 `auto` 模式");
    assert.equal(outcome.body.lede, null);
    const [request] = llm.requests;
    assert.equal(request?.role, "deep");
    assert.equal(request?.timeoutMs, 600_000);
    assert.match(outcome.promptHash, /^[0-9a-f]{64}$/u);
  });

  test("an answer whose every section cleans away is written again", async () => {
    const llm = scriptedLlm().answer("deep", {
      headline: "Headline",
      sections: [{ heading: "H", text: "[1]", items: [1] }],
    });
    await assert.rejects(
      brief.write(context(llm), { window: WINDOW, draft: null, items: [item("a", 2)] }),
      {
        code: "invalid_response",
      },
    );
  });

  test("the system prompt has the opening state its story on its own, the headline being unseen", () => {
    for (const id of ["zh-CN", "ja", "en"] as const) {
      const system = systemPrompt(testLocale(id));
      assert.match(
        system,
        /readers see only the date as the brief's title, the first section's opening sentence must state that story's central fact on its own, even when the headline already says it\./u,
        id,
      );
      assert.match(system, /Never restate what a section heading already says/u, id);
      assert.match(system, /Start directly with the change or finding\. Use no stock openers/u, id);
      assert.doesNotMatch(
        system,
        /without repeating the headline|restating the headline|the headline or a heading|重复标题|复述标题|見出しを繰り返|見出しの繰り返し/u,
        id,
      );
    }
  });

  test("the system prompt asks for the locale's length and carries its writing rules", () => {
    const zh = systemPrompt(testLocale("zh-CN"));
    assert.match(
      zh,
      /800 to 1200 Chinese characters \(count each Latin word, number or code identifier as two\)/u,
    );
    assert.match(zh, /They use Codex, Claude, GLM, Antigravity every day/u);
    assert.match(zh, /Write in the zh-CN locale\./u);
    assert.match(systemPrompt(testLocale("en")), /450 to 650 words/u);
  });

  test("a deployment's profile reaches the prompt, and an invalid one fails at build time", () => {
    const custom = systemPrompt(testLocale("en"), {
      readers: "data engineers",
      topics: ["pipelines"],
      products: [],
    });
    assert.match(custom, /The readers are data engineers\./u);
    assert.match(custom, /They follow pipelines\./u);
    assert.doesNotMatch(custom, /They use/u);
    assert.throws(
      () =>
        daily({
          to: "news",
          closesAt: "07:30",
          publishAfterMinutes: 30,
          staleAfterHours: 4,
          profile: { products: [""] },
        }),
      { code: "invalid_config" },
    );
  });

  test("a Latin word, number or identifier counts as two characters in Chinese and Japanese", () => {
    assert.equal(readingLength("设置 `CLAUDE_CONFIG_DIR` 后生效", "zh-CN"), 2 + 2 + 3);
    assert.equal(readingLength("Claude Code 2.1.348 发布", "ja"), 6 + 2);
    assert.equal(readingLength("Claude Code 2.1.348 ships", "en"), 4);
  });

  test("the offline answer fits the schema and cites the weightiest item", () => {
    const { prompt } = dailyPrompt({
      window: WINDOW,
      draft: null,
      items: [item("a", 1), item("b", 3)],
    });
    const answer = responseSchema.parse(offlineIssue(JSON.parse(prompt), "ja"));
    assert.deepStrictEqual(answer.sections[0]?.items, [1]);
    assert.match(answer.headline, /^オフライン例：Headline b/u);
    assert.equal(offlineIssue({ title: "x", notes: "y" }, "ja"), null);
  });
});
