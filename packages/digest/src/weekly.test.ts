import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DigestContext, DigestInput, DigestItem, Original, Tier } from "@tracker/engine";
import { memoryBlobs } from "@tracker/engine/memory";
import {
  TEST_EPOCH,
  documentRow,
  entryRow,
  fakeHash,
  recordingLogger,
  scriptedLlm,
  testLocale,
} from "@tracker/engine/testing";
import type { ScriptedLlm } from "@tracker/engine/testing";

import { offlineIssue } from "./offline.ts";
import { clip } from "./original.ts";
import {
  leadSchema,
  planPrompt,
  planSchema,
  planSystem,
  sectionItems,
  sectionLength,
  sectionSchema,
  sectionSystem,
  weekly,
} from "./weekly.ts";

const DAY = 86_400_000;
const WINDOW = { key: "2026-01-05", windowStart: TEST_EPOCH - 7 * DAY, windowEnd: TEST_EPOCH };

function item(
  key: string,
  tier: Tier | null,
  extra: { delivered?: boolean; listedAt?: number; evidence?: boolean } = {},
): DigestItem {
  return {
    entry: entryRow({
      key,
      tier,
      outcome: tier === null ? "timeline" : "notify",
      status: "listed",
      listedAt: extra.listedAt ?? TEST_EPOCH - DAY,
    }),
    document: documentRow({
      headline: `Headline ${key}`,
      summary: `Reading summary of ${key}.`,
      blocks: [{ kind: "points", items: [{ text: `Reading point of ${key}` }] }],
    }),
    evidenceRef: extra.evidence === false ? null : fakeHash(`evidence:${key}`),
    delivered: extra.delivered ?? false,
  };
}

function product(key: string, name: string, tier: Tier): DigestItem {
  const one = item(key, tier);
  return { ...one, entry: { ...one.entry, origin: { name, icon: null } } };
}

function originalOf(key: string): Original {
  return {
    title: `Original title ${key}`,
    text: `The original text of ${key}.`,
    discussion: [`A comment on ${key}.`],
  };
}

interface Context extends DigestContext {
  readonly asked: string[];
}

function context(
  llm: ScriptedLlm,
  originals: (key: string) => Original | null = originalOf,
): Context {
  const asked: string[] = [];
  return {
    now: () => TEST_EPOCH,
    deadline: TEST_EPOCH + 600_000,
    log: recordingLogger(),
    locale: testLocale("zh-CN"),
    timeZone: "Asia/Tokyo",
    blobs: memoryBlobs(),
    llm,
    asked,
    async original(one) {
      asked.push(one.entry.key);
      return originals(one.entry.key);
    },
  };
}

const report = weekly({
  weekday: 1,
  closesAt: "07:30",
  writeAfterMinutes: 30,
  publishAfterMinutes: 90,
  staleAfterHours: 24,
});

function input(items: readonly DigestItem[], draft: unknown = null): DigestInput {
  return { window: WINDOW, items, draft };
}

const ITEMS = [
  item("release-1", 2, { listedAt: TEST_EPOCH - 6 * DAY }),
  item("story", 3, { delivered: true }),
  item("release-2", 3, { listedAt: TEST_EPOCH - 2 * DAY }),
  item("minor", 1),
  item("listed", null),
  item("unkept", 3, { evidence: false }),
];

function promptOf(llm: ScriptedLlm, index: number): Record<string, unknown> {
  return JSON.parse(llm.requests[index]?.prompt ?? "{}") as Record<string, unknown>;
}

// Runs every step of the report: the plan, then one section per step, until it is an issue.
async function writeAll(ctx: DigestContext, items: readonly DigestItem[]) {
  let draft: unknown = null;
  for (let step = 0; step < 10; step += 1) {
    const outcome = await report.write(ctx, input(items, draft));
    if (outcome.kind !== "draft") return { outcome, steps: step + 1 };
    ({ draft } = outcome);
  }
  throw new Error("The report did not finish");
}

describe("weekly report", () => {
  test("the report closes on Monday morning, comes out on the site only and has its title", () => {
    assert.equal(report.id, "weekly");
    assert.equal(report.to, undefined);
    assert.deepStrictEqual(report.schedule, {
      every: "week",
      weekday: 1,
      closesAt: "07:30",
      writeAfterMinutes: 30,
      publishAfterMinutes: 90,
      staleAfterHours: 24,
    });
    assert.equal(report.title["zh-CN"], "周报");
    assert.throws(() => weekly({ ...report.schedule, weekday: 1, profile: { readers: "" } }), {
      code: "invalid_config",
    });
  });

  test("the plan sees each tiered item with a kept original by its reading, weightiest first", () => {
    const { ordered, prompt } = planPrompt(input(ITEMS), "Asia/Tokyo");
    assert.deepStrictEqual(
      ordered.map((one) => one.entry.key),
      ["story", "release-2", "release-1", "minor"],
    );
    const parsed = JSON.parse(prompt) as {
      digest: string;
      step: string;
      items: { n: number; headline: string; summary: string; date: string }[];
    };
    assert.equal(parsed.digest, "weekly");
    assert.equal(parsed.step, "plan");
    assert.deepStrictEqual(
      parsed.items.map((one) => [one.n, one.headline]),
      [
        [1, "Headline story"],
        [2, "Headline release-2"],
        [3, "Headline release-1"],
        [4, "Headline minor"],
      ],
    );
    assert.equal(parsed.items[0]?.summary, "Reading summary of story.");
    assert.match(planSystem(), /only to judge what the item is about/u);
  });

  test("a top-tier item the plan leaves out joins its product's section, or a closing one", async () => {
    const items = [
      product("orca-2", "orca", 3),
      product("orca-1", "orca", 2),
      product("pi", "pi", 3),
      product("story", "hn", 3),
    ];
    const { prompt } = planPrompt(input(items), "UTC");
    assert.deepStrictEqual((JSON.parse(prompt) as { must_cover: number[] }).must_cover, [1, 2, 3]);
    const llm = scriptedLlm().answer("deep", {
      sections: [
        { heading: "Story", focus: "The story.", items: [3] },
        { heading: "Orca", focus: "Orca's week.", items: [4] },
      ],
    });
    const outcome = await report.write(context(llm), input(items));
    assert.equal(outcome.kind, "draft");
    const plan = (outcome as { draft: { plan: { heading: string; entries: string[] }[] } }).draft
      .plan;
    const id = (key: string) => items.find((one) => one.entry.key === key)?.entry.id;
    assert.deepStrictEqual(
      plan.map((section) => [section.heading, section.entries]),
      [
        ["Story", [id("story")]],
        ["Orca", [id("orca-1"), id("orca-2")]],
        ["pi", [id("pi")]],
      ],
    );
  });

  test("a top-tier item a section leaves uncited is logged", async () => {
    const llm = scriptedLlm()
      .answer("deep", { sections: [{ heading: "Lead", focus: "Both.", items: [1, 2] }] })
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        heading: "头条",
        paragraphs: [{ text: "只写了一件事。", items: [1] }],
      });
    const ctx = context(llm);
    await writeAll(ctx, ITEMS);
    const release2 = ITEMS.find((one) => one.entry.key === "release-2")?.entry.id;
    const records = (ctx.log as ReturnType<typeof recordingLogger>).records;
    assert.deepStrictEqual(
      records.filter((record) => record.event === "digest.weekly.uncited").map((one) => one.fields),
      [{ section: 1, uncited: [release2] }],
    );
  });

  test("an item number the model writes into the prose is taken out", async () => {
    const llm = scriptedLlm()
      .answer("deep", { sections: [{ heading: "Lead", focus: "The story.", items: [1] }] })
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        heading: "头条",
        paragraphs: [{ text: "正文一（1）。正文二 (1)(2)[1]。第 (3) 版。", items: [1] }],
      });
    const { outcome } = await writeAll(context(llm), ITEMS);
    assert.equal(
      outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
      "正文一。正文二。第 (3) 版。",
    );
  });

  test("a week without an item of importance 2 or 3 is quiet, without a model call", async () => {
    const llm = scriptedLlm();
    const outcome = await report.write(
      context(llm),
      input([item("minor", 1), item("listed", null), item("unkept", 3, { evidence: false })]),
    );
    assert.deepStrictEqual(outcome, { kind: "nothing", reason: "quiet_window" });
    assert.equal(llm.requests.length, 0);
  });

  test("a plan with no usable section is a quiet week", async () => {
    const llm = scriptedLlm().answer("deep", {
      sections: [{ heading: "X", focus: "Y", items: [9] }],
    });
    const outcome = await report.write(context(llm), input(ITEMS));
    assert.deepStrictEqual(outcome, { kind: "nothing", reason: "quiet_window" });
  });

  test("each section is written from its items' originals, never their readings", async () => {
    const llm = scriptedLlm()
      .answer(
        "deep",
        {
          sections: [
            { heading: "Lead", focus: "The story.", items: [1, 1] },
            { heading: "Releases", focus: "Both releases.", items: [2, 3, 1, 42] },
          ],
        },
        { model: "plan/model", usage: { inputTokens: 200, outputTokens: 100 } },
      )
      .answer("deep", {
        headline: "本周最大的事",
        lede: "开篇两句话。",
        heading: "头条",
        paragraphs: [{ text: "头条正文 https://example.com 。", items: [1, 7] }],
      })
      .answer(
        "deep",
        {
          heading: "发布",
          paragraphs: [
            { text: "两次发布。", items: [2, 1] },
            { text: "[1]", items: [1] },
          ],
        },
        { model: "other/model", usage: { inputTokens: 5, outputTokens: 2 } },
      );
    const ctx = context(llm);
    const { outcome, steps } = await writeAll(ctx, ITEMS);
    assert.equal(steps, 3);
    assert.deepStrictEqual(ctx.asked, ["story", "release-2", "release-1"]);

    const lead = promptOf(llm, 1);
    assert.equal(lead["lead"], true);
    assert.deepStrictEqual(lead["outline"], [
      { section: 1, heading: "Lead", focus: "The story.", yours: true },
      { section: 2, heading: "Releases", focus: "Both releases." },
    ]);
    assert.deepStrictEqual(lead["earlier"], []);
    assert.deepStrictEqual(lead["items"], [
      {
        n: 1,
        origin: "Origin alpha",
        date: "2025-12-31",
        importance: 3,
        sent: true,
        title: "Original title story",
        text: "The original text of story.",
        discussion: ["A comment on story."],
      },
    ]);
    const second = promptOf(llm, 2);
    assert.equal(second["lead"], false);
    assert.deepStrictEqual(second["earlier"], [{ heading: "头条", text: "头条正文。" }]);
    for (const index of [1, 2]) {
      const prompt = llm.requests[index]?.prompt ?? "";
      assert.ok(!prompt.includes("Reading summary"), "a section never reads a summary");
      assert.ok(!prompt.includes("Reading point"), "a section never reads a reading's points");
    }
    assert.match(llm.requests[1]?.system ?? "", /together with the report's headline and lede/u);
    assert.doesNotMatch(llm.requests[2]?.system ?? "", /headline and lede/u);

    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    const [story, release2, release1] = ["story", "release-2", "release-1"].map(
      (key) => ITEMS.find((one) => one.entry.key === key)?.entry.id,
    );
    assert.deepStrictEqual(outcome.body, {
      headline: "本周最大的事",
      lede: "开篇两句话。",
      sections: [
        {
          heading: "头条",
          paragraphs: [
            { text: "头条正文。", refs: [{ entry: story ?? "", label: "Headline story" }] },
          ],
        },
        {
          heading: "发布",
          paragraphs: [
            {
              text: "两次发布。",
              refs: [
                { entry: release1 ?? "", label: "Headline release-1" },
                { entry: release2 ?? "", label: "Headline release-2" },
              ],
            },
          ],
        },
      ],
    });
    assert.equal(outcome.model, "plan/model, scripted-deep, other/model");
    assert.deepStrictEqual(outcome.usage, { inputTokens: 205, outputTokens: 102 });
  });

  test("a section whose originals are all gone is passed over, and the next one leads", async () => {
    const llm = scriptedLlm()
      .answer("deep", {
        sections: [
          { heading: "Gone", focus: "Unreadable.", items: [1] },
          { heading: "Kept", focus: "Readable.", items: [2] },
        ],
      })
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        heading: "保留",
        paragraphs: [{ text: "正文。", items: [1] }],
      });
    const ctx = context(llm, (key) => (key === "story" ? null : originalOf(key)));
    const { outcome } = await writeAll(ctx, ITEMS);
    assert.equal(llm.requests.length, 2);
    assert.equal(promptOf(llm, 1)["lead"], true);
    assert.equal(outcome.kind === "issue" ? outcome.body.headline : null, "头条");
  });

  test("a lead section without a headline is a model slip, written again", async () => {
    const llm = scriptedLlm()
      .answer("deep", { sections: [{ heading: "Lead", focus: "The story.", items: [1] }] })
      .answer("deep", {
        headline: "",
        lede: "",
        heading: "头条",
        paragraphs: [{ text: "正文。", items: [1] }],
      });
    const ctx = context(llm);
    const first = await report.write(ctx, input(ITEMS));
    assert.equal(first.kind, "draft");
    if (first.kind !== "draft") return;
    await assert.rejects(report.write(ctx, input(ITEMS, first.draft)), {
      code: "invalid_response",
    });
  });

  test("a draft that is not the report's is refused", async () => {
    await assert.rejects(report.write(context(scriptedLlm()), input(ITEMS, { next: 1 })), {
      code: "invalid_data",
    });
  });

  test("a section reads at most its share of each original, and the step's total", () => {
    const items = [3, 3, 3, 3, 2, 2].map((tier, index) => ({
      item: item(`k${index}`, tier as Tier),
      original: {
        title: null,
        text: "Sentence one. ".repeat(3000),
        discussion: ["Sentence one. ".repeat(200), "Sentence one. ".repeat(200)],
      },
    }));
    const read = sectionItems(items, "Asia/Tokyo", TEST_EPOCH);
    const sizes = read.map(
      (one) => (one.text?.length ?? 0) + (one.discussion ?? []).join("").length,
    );
    assert.ok(sizes.reduce((a, b) => a + b, 0) <= 60_000);
    assert.ok((sizes[0] ?? 0) > (sizes[5] ?? 0));
    assert.ok(read.every((one) => one.truncated === true));
    assert.ok(read.every((one, index) => one.title === items[index]?.item.entry.title));
    const short = sectionItems(
      [{ item: item("a", 2), original: { title: "T", text: "Short.", discussion: [] } }],
      "Asia/Tokyo",
      TEST_EPOCH,
    );
    assert.deepStrictEqual(
      [short[0]?.text, short[0]?.truncated, short[0]?.discussion],
      ["Short.", undefined, undefined],
    );
  });

  test("an original is cut at a paragraph or sentence near the limit, else at the limit", () => {
    assert.deepStrictEqual(clip("  Short.  ", 100), { text: "Short.", truncated: false });
    assert.deepStrictEqual(clip("First paragraph here.\n\nSecond one is long.", 26), {
      text: "First paragraph here.",
      truncated: true,
    });
    assert.deepStrictEqual(clip("一句话。另一句话很长很长", 8), {
      text: "一句话。另一句话",
      truncated: true,
    });
    assert.deepStrictEqual(clip("abcdefghij", 4), { text: "abcd", truncated: true });
  });

  test("the sections share the length, the lead taking more, inside the report's range", () => {
    const locale = testLocale("zh-CN");
    const [leadLow, leadHigh] = sectionLength(locale, 5, true);
    const [low, high] = sectionLength(locale, 5, false);
    assert.ok(leadHigh > high && leadLow > low);
    assert.ok(leadHigh + 4 * high <= 4000 * 0.85);
    assert.ok(leadLow + 4 * low <= 2000);
    const system = sectionSystem(
      locale,
      { readers: "r", topics: ["t"], products: [] },
      {
        index: 0,
        of: 5,
        lead: true,
      },
    );
    assert.match(system, /count each Latin word, number or code identifier as two/u);
    assert.match(system, /2000 to 4000/u);
    assert.match(system, /lede: [^\n]*from this section's items only/u);
    assert.match(system, /never a catch-all/u);
    assert.match(system, /runs at most about 60 Chinese characters/u);
    assert.match(system, /never as two numbers/u);
    assert.match(
      system,
      /they come before the length, so cut other material first and never drop one/u,
    );
  });

  test("a section answer holds one to three paragraphs", () => {
    const paragraph = { text: "段落。", items: [1] };
    assert.ok(sectionSchema.safeParse({ heading: "标题", paragraphs: [paragraph] }).success);
    assert.ok(!sectionSchema.safeParse({ heading: "标题", paragraphs: [] }).success);
    assert.ok(
      !sectionSchema.safeParse({
        heading: "标题",
        paragraphs: Array.from({ length: 4 }, () => paragraph),
      }).success,
    );
  });

  test("the offline answers fit every step's schema and cite the weightiest item", () => {
    const plan = planSchema.parse(
      offlineIssue(JSON.parse(planPrompt(input(ITEMS), "UTC").prompt), "ja"),
    );
    assert.deepStrictEqual(plan.sections[0]?.items, [1]);
    const section = {
      digest: "weekly",
      step: "section",
      lead: false,
      items: [{ n: 1, title: "T", text: "X" }],
    };
    assert.deepStrictEqual(
      sectionSchema.parse(offlineIssue(section, "ja")).paragraphs[0]?.items,
      [1],
    );
    const lead = leadSchema.parse(offlineIssue({ ...section, lead: true }, "ja"));
    assert.match(lead.headline, /^オフライン例：/u);
  });
});
