import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { digestBodySchema } from "@tracker/engine";
import type {
  DigestContext,
  DigestInput,
  DigestItem,
  DigestSection,
  Original,
  Tier,
} from "@tracker/engine";
import { PLAIN_PROSE } from "@tracker/editorial";
import { AppError } from "@tracker/kernel";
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
import { answeringLlm } from "@tracker/engine/testing";
import type { ScriptedLlm } from "@tracker/engine/testing";

import { offlineIssue } from "./offline.ts";
import { clip } from "./original.ts";
import { spacedHan } from "./prose.ts";
import {
  firstSentence,
  keptOf,
  leadSchema,
  planPrompt,
  planSchema,
  planSystem,
  sectionItems,
  sectionLength,
  sectionSchema,
  sectionSystem,
  settlePlan,
  weekly,
} from "./weekly.ts";

const DAY = 86_400_000;
const WINDOW = { key: "2026-01-05", windowStart: TEST_EPOCH - 7 * DAY, windowEnd: TEST_EPOCH };

// Which item an evidence blob belongs to, so a test's originals are looked up by key.
const EVIDENCE = new Map<string, string>();

function evidenceOf(key: string, revision = 1): string {
  const ref = fakeHash(`evidence:${key}:${revision}`);
  EVIDENCE.set(ref, revision === 1 ? key : `${key}@${revision}`);
  return ref;
}

function item(
  key: string,
  tier: Tier | null,
  extra: {
    delivered?: boolean;
    listedAt?: number;
    evidence?: boolean;
    release?: boolean;
    publishedAt?: number;
  } = {},
): DigestItem {
  return {
    entry: entryRow({
      key,
      tier,
      outcome: tier === null ? "timeline" : "notify",
      status: "listed",
      listedAt: extra.listedAt ?? TEST_EPOCH - DAY,
      ...(extra.publishedAt === undefined ? {} : { publishedAt: extra.publishedAt }),
    }),
    document: documentRow({
      headline: `Headline ${key}`,
      summary: `Reading summary of ${key}. A second sentence.`,
      blocks: [{ kind: "points", items: [{ text: `Reading point of ${key}` }] }],
    }),
    evidenceRef: extra.evidence === false ? null : evidenceOf(key),
    delivered: extra.delivered ?? false,
    release: extra.release ?? false,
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
  readonly log: ReturnType<typeof recordingLogger>;
}

function context(
  llm: ScriptedLlm,
  options: {
    readonly originals?: (key: string) => Original | null;
    readonly lastAttempt?: boolean;
    readonly window?: readonly DigestItem[];
  } = {},
): Context {
  const asked: string[] = [];
  const originals = options.originals ?? originalOf;
  return {
    now: () => TEST_EPOCH,
    deadline: TEST_EPOCH + 600_000,
    lastAttempt: options.lastAttempt ?? false,
    log: recordingLogger(),
    locale: testLocale("zh-CN"),
    timeZone: "Asia/Tokyo",
    blobs: memoryBlobs(),
    llm,
    asked,
    async original(_source, evidenceRef) {
      const key = EVIDENCE.get(evidenceRef) ?? "";
      asked.push(key);
      return originals(key);
    },
    window: async () => options.window ?? [],
  };
}

function events(ctx: Context, event: string): unknown[] {
  return ctx.log.records.filter((record) => record.event === event).map((one) => one.fields);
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

// A plan answer with these sections, the week's line and nothing superseded unless given.
function plan(sections: readonly unknown[], superseded: readonly unknown[] = []) {
  return { line: "The week's line.", sections, superseded };
}

function promptOf(llm: ScriptedLlm, index: number): Record<string, unknown> {
  return JSON.parse(llm.requests[index]?.prompt ?? "{}") as Record<string, unknown>;
}

// Runs every step of the report: the plan, then one section per step, until it is an issue. As in
// the engine, only the first step is given the window's items.
async function writeAll(ctx: DigestContext, items: readonly DigestItem[]) {
  let draft: unknown = null;
  for (let step = 0; step < 10; step += 1) {
    const outcome = await report.write(ctx, input(draft === null ? items : [], draft));
    if (outcome.kind !== "draft") return { outcome, steps: step + 1 };
    ({ draft } = outcome);
  }
  throw new Error("The report did not finish");
}

// A lead section's answer with these paragraphs.
function leadAnswer(paragraphs: { text: string; items: number[] }[]) {
  return { paragraphs, headline: "头条", lede: "开篇。" };
}

// The draft the plan step leaves for ITEMS with the plan `llm` answers first.
async function planned(llm: ScriptedLlm): Promise<unknown> {
  const first = await report.write(context(llm), input(ITEMS));
  assert.equal(first.kind, "draft");
  return first.kind === "draft" ? first.draft : null;
}

// The text a one-section report stores when its writer answers `text` and its item's original
// holds these lines of notes.
function writtenWith(text: string, notes: readonly string[]) {
  const llm = scriptedLlm()
    .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
    .answer("deep", leadAnswer([{ text, items: [3] }]));
  const originals = (key: string): Original => ({
    ...originalOf(key),
    text: [`The original text of ${key}.`, ...notes].join("\n"),
  });
  return writeAll(context(llm, { originals }), ITEMS).then(({ outcome }) =>
    outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
  );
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

  test("the plan reads every item listed in the week as a compact index, in the order listed", () => {
    const minorRelease = item("minor-release", 1, {
      release: true,
      publishedAt: TEST_EPOCH - 3 * DAY,
    });
    const { ordered, prompt } = planPrompt(input([...ITEMS, minorRelease]), "Asia/Tokyo");
    assert.deepStrictEqual(
      ordered.map((one) => one.entry.key),
      ["release-1", "release-2", "story", "unkept", "minor", "minor-release", "listed"],
    );
    const parsed = JSON.parse(prompt) as {
      digest: string;
      step: string;
      week: { from: string; to: string };
      items: Record<string, unknown>[];
    };
    assert.equal(parsed.digest, "weekly");
    assert.equal(parsed.step, "plan");
    assert.deepStrictEqual(parsed.week, { from: "2025-12-25", to: "2026-01-01" });
    assert.deepStrictEqual(
      parsed.items.map((one) => [one["n"], one["listed"], one["importance"], one["headline"]]),
      [
        [1, "2025-12-26 09:00", 2, "Headline release-1"],
        [2, "2025-12-30 09:00", 3, "Headline release-2"],
        [3, "2025-12-31 09:00", 3, "Headline story"],
        [4, "2025-12-31 09:00", 3, "Headline unkept"],
        [5, "2025-12-31 09:00", 1, "Headline minor"],
        [6, "2025-12-31 09:00", 1, "Headline minor-release"],
        [7, "2025-12-31 09:00", 0, "Headline listed"],
      ],
    );
    assert.deepStrictEqual(parsed.items[5], {
      n: 6,
      listed: "2025-12-31 09:00",
      published: "2025-12-29 09:00",
      kind: "release",
      origin: "Origin alpha",
      importance: 1,
      sent: false,
      headline: "Headline minor-release",
      summary: "Reading summary of minor-release.",
    });
    assert.equal(parsed.items[2]?.["kind"], "story");
    assert.equal(parsed.items[3]?.["original"], false);
    assert.equal(parsed.items[2]?.["original"], undefined);
    assert.ok(!prompt.includes("must_cover"));
    assert.match(planSystem(testLocale("zh-CN")), /only to judge what an item is about/u);
    assert.match(planSystem(testLocale("zh-CN")), /covering every notable item is not a goal/u);
    assert.match(planSystem(testLocale("zh-CN")), /original false has no original text/u);
    assert.match(
      planSystem(testLocale("zh-CN")),
      /heading: [^\n]*in Simplified Chinese, at most 12/u,
    );
    assert.match(planSystem(testLocale("zh-CN")), /never a catch-all/u);
    assert.match(planSystem(testLocale("en")), /heading: [^\n]*in English, at most 5 words/u);
  });

  test("a summary is cut to its first sentence for the index", () => {
    assert.equal(firstSentence("One change. Another one."), "One change.");
    assert.equal(firstSentence("版本 `v1.2` 加入新命令。另一句。"), "版本 `v1.2` 加入新命令。");
    assert.equal(firstSentence("No end mark"), "No end mark");
  });

  test("a minor correction of a top story is in the plan's view, and the plan drops the story it corrects", async () => {
    const launch = item("launch", 3, { listedAt: TEST_EPOCH - 4 * DAY });
    const correction = item("correction", 1, { listedAt: TEST_EPOCH - DAY });
    const llm = scriptedLlm().answer(
      "deep",
      plan(
        [{ heading: "Launch", focus: "As corrected.", items: [2] }],
        [{ n: 1, by: 2, note: "Corrected later." }],
      ),
    );
    const ctx = context(llm);
    const first = await report.write(ctx, input([launch, correction]));
    const parsed = promptOf(llm, 0) as { items: { headline: string }[] };
    assert.deepStrictEqual(
      parsed.items.map((one) => one.headline),
      ["Headline launch", "Headline correction"],
    );
    assert.equal(first.kind, "draft");
    const draft = (first.kind === "draft" ? first.draft : null) as {
      plan: { entries: string[] }[];
      superseded: { entry: string; by: string }[];
    };
    assert.deepStrictEqual(draft.plan[0]?.entries, [correction.entry.id]);
    assert.deepStrictEqual(
      draft.superseded.map((one) => [one.entry, one.by]),
      [[launch.entry.id, correction.entry.id]],
    );
  });

  test("a later item supersedes an earlier one, and the sections know what was superseded", async () => {
    const items = [
      {
        ...product("tool-1", "tool", 3),
        entry: { ...product("tool-1", "tool", 3).entry, listedAt: TEST_EPOCH - 3 * DAY },
      },
      {
        ...product("essay", "hn", 3),
        entry: { ...product("essay", "hn", 3).entry, listedAt: TEST_EPOCH - 2 * DAY },
      },
      {
        ...product("tool-2", "tool", 3),
        entry: { ...product("tool-2", "tool", 3).entry, listedAt: TEST_EPOCH - DAY },
      },
      {
        ...product("other", "x", 3),
        entry: { ...product("other", "x", 3).entry, listedAt: TEST_EPOCH - DAY / 2 },
      },
    ];
    const id = (key: string) => items.find((one) => one.entry.key === key)?.entry.id ?? "";
    const title = (key: string) => items.find((one) => one.entry.key === key)?.entry.title ?? "";
    const llm = scriptedLlm()
      .answer(
        "deep",
        plan(
          [{ heading: "Tool", focus: "Where the tool ended the week.", items: [3] }],
          [{ n: 1, by: 3, note: "The rollback undid it." }],
        ),
      )
      .answer("deep", {
        headline: "工具回滚",
        lede: "开篇。",
        paragraphs: [{ text: "回滚后的现状。", items: [3] }],
      });
    const ctx = context(llm);
    const first = await report.write(ctx, input(items));
    assert.equal(first.kind, "draft");
    if (first.kind !== "draft") return;
    const draft = first.draft as { line: string; superseded: unknown[] };
    assert.equal(draft.line, "The week's line.");
    assert.deepStrictEqual(draft.superseded, [
      { entry: id("tool-1"), by: id("tool-2"), note: "The rollback undid it." },
    ]);

    const done = await report.write(ctx, input([], first.draft));
    assert.equal(done.kind, "issue");
    const section = promptOf(llm, 1);
    assert.equal(section["line"], "The week's line.");
    assert.deepStrictEqual(section["superseded"], [
      { title: title("tool-1"), by: title("tool-2") },
    ]);
    assert.deepStrictEqual(
      (section["items"] as { title: string }[]).map((one) => one.title),
      ["Original title tool-2"],
    );
    assert.deepStrictEqual(ctx.asked, ["tool-2"]);
  });

  test("a top-tier item a section leaves uncited is logged", async () => {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "Both.", items: [3, 2] }]))
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        paragraphs: [{ text: "只写了一件事。", items: [3] }],
      });
    const ctx = context(llm);
    await writeAll(ctx, ITEMS);
    const release2 = ITEMS.find((one) => one.entry.key === "release-2")?.entry.id;
    assert.deepStrictEqual(events(ctx, "digest.weekly.uncited"), [
      { section: 1, uncited: [release2] },
    ]);
  });

  test("an item number the model writes into the prose is taken out", async () => {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "The story.", items: [3, 2] }]))
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        paragraphs: [{ text: "正文一。第 (1) 版。 [3 2", items: [3] }],
      });
    const { outcome } = await writeAll(context(llm), ITEMS);
    assert.equal(
      outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
      "正文一。第 (1) 版。",
    );
  });

  test("an empty week is quiet without a model call, and a week of minor items is still planned", async () => {
    const llm = scriptedLlm().answer("deep", plan([]));
    assert.deepStrictEqual(await report.write(context(llm), input([])), {
      kind: "nothing",
      reason: "quiet_window",
    });
    assert.equal(llm.requests.length, 0);
    const minor = [
      item("minor", 1, { release: true }),
      item("listed", null),
      item("unkept", 3, { evidence: false }),
    ];
    assert.deepStrictEqual(await report.write(context(llm), input(minor)), {
      kind: "nothing",
      reason: "quiet_window",
    });
    assert.equal(llm.requests.length, 1);
  });

  test("a plan with no usable section is a quiet week", async () => {
    const llm = scriptedLlm().answer("deep", plan([{ heading: "X", focus: "Y", items: [9] }]));
    const outcome = await report.write(context(llm), input(ITEMS));
    assert.deepStrictEqual(outcome, { kind: "nothing", reason: "quiet_window" });
  });

  test("each section is written from its items' originals, never their readings", async () => {
    const llm = scriptedLlm()
      .answer(
        "deep",
        plan([
          { heading: "Lead", focus: "The story.", items: [3, 3] },
          { heading: "Releases", focus: "Both releases.", items: [2, 1, 3, 42] },
        ]),
        { model: "plan/model", usage: { inputTokens: 200, outputTokens: 100 } },
      )
      .answer("deep", {
        headline: "本周最大的事",
        lede: "开篇两句话。",
        paragraphs: [{ text: "头条正文 https://example.com 。", items: [3, 7] }],
      })
      .answer(
        "deep",
        {
          paragraphs: [{ text: "两次发布。", items: [2, 1] }],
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
        n: 3,
        origin: "Origin alpha",
        listed: "2025-12-31 09:00",
        importance: 3,
        sent: true,
        title: "Original title story",
        text: "The original text of story.",
        discussion: ["A comment on story."],
      },
    ]);
    const second = promptOf(llm, 2);
    assert.equal(second["lead"], false);
    assert.deepStrictEqual(second["earlier"], [{ heading: "Lead", text: "头条正文。" }]);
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
          heading: "Lead",
          paragraphs: [
            { text: "头条正文。", refs: [{ entry: story ?? "", label: "Headline story" }] },
          ],
        },
        {
          heading: "Releases",
          paragraphs: [
            {
              text: "两次发布。",
              refs: [
                { entry: release2 ?? "", label: "Headline release-2" },
                { entry: release1 ?? "", label: "Headline release-1" },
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
      .answer(
        "deep",
        plan([
          { heading: "Gone", focus: "Unreadable.", items: [3] },
          { heading: "Kept", focus: "Readable.", items: [2] },
        ]),
      )
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        paragraphs: [{ text: "正文。", items: [2] }],
      });
    const ctx = context(llm, { originals: (key) => (key === "story" ? null : originalOf(key)) });
    const { outcome } = await writeAll(ctx, ITEMS);
    assert.equal(llm.requests.length, 2);
    assert.equal(promptOf(llm, 1)["lead"], true);
    assert.equal(outcome.kind === "issue" ? outcome.body.headline : null, "头条");
  });

  test("a lead section without a headline is a model slip, written again", async () => {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "The story.", items: [3] }]))
      .answer("deep", {
        headline: "",
        lede: "",
        paragraphs: [{ text: "正文。", items: [1] }],
      });
    const ctx = context(llm);
    const first = await report.write(ctx, input(ITEMS));
    assert.equal(first.kind, "draft");
    if (first.kind !== "draft") return;
    await assert.rejects(report.write(ctx, input([], first.draft)), {
      code: "invalid_response",
    });
  });

  test("a draft that is not the report's starts the week over from the window", async () => {
    const llm = scriptedLlm().answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]));
    const ctx = context(llm, { window: ITEMS });
    const outcome = await report.write(ctx, input([], { next: 1 }));
    assert.equal(outcome.kind, "draft");
    assert.equal(promptOf(llm, 0)["step"], "plan");
    assert.equal(events(ctx, "digest.weekly.draft_malformed").length, 1);
  });

  describe("a contradictory plan is repaired, never refused", () => {
    // Five items, n 1 to 5 in the order listed.
    const week = ["a", "b", "c", "d", "e"].map((key, index) =>
      item(key, 3, { listedAt: TEST_EPOCH - (5 - index) * DAY }),
    );
    const id = (n: number) => week[n - 1]?.entry.id ?? "";

    function settle(answer: unknown) {
      const ctx = context(scriptedLlm());
      const { ordered } = planPrompt(input(week), "UTC");
      const settled = settlePlan(planSchema.parse(answer), ordered, ctx.log);
      return { ...settled, repairs: events(ctx, "digest.weekly.plan_repaired") };
    }

    test("an item placed and superseded by another placed item leaves its section", () => {
      const { outline, superseded, repairs } = settle(
        plan(
          [
            { heading: "Rollout", focus: "F.", items: [1, 2] },
            { heading: "Alone", focus: "F.", items: [3] },
            { heading: "Fix", focus: "F.", items: [4] },
          ],
          [
            { n: 1, by: 2, note: "Rolled back." },
            { n: 3, by: 4, note: "Fixed later." },
          ],
        ),
      );
      assert.deepStrictEqual(
        outline.map((section) => [section.heading, section.entries]),
        [
          ["Rollout", [id(2)]],
          ["Fix", [id(4)]],
        ],
      );
      assert.deepStrictEqual(
        superseded.map((one) => [one.entry, one.by]),
        [
          [id(1), id(2)],
          [id(3), id(4)],
        ],
      );
      assert.deepStrictEqual(repairs, [
        { n: 1, by: 2, final: 2, repair: "drop_wins", replacement: "placed" },
        { n: 3, by: 4, final: 4, repair: "drop_wins", replacement: "placed" },
        { section: "Alone", repair: "emptied" },
      ]);
    });

    test("a supersession to no item, to itself, or through one that leaves the week keeps a placed item and leaves an unplaced one below the bar", () => {
      const { outline, superseded, repairs } = settle(
        plan(
          [{ heading: "Kept", focus: "F.", items: [1, 2, 3] }],
          [
            { n: 1, by: 0, note: "No replacement." },
            { n: 2, by: 2, note: "Itself." },
            { n: 3, by: 99, note: "No such item." },
            { n: 4, by: 5, note: "Through 5, 1 and out of the week." },
            { n: 5, by: 1, note: "Through 1 and out of the week." },
          ],
        ),
      );
      assert.deepStrictEqual(outline[0]?.entries, [id(1), id(2), id(3)]);
      assert.deepStrictEqual(superseded, []);
      assert.deepStrictEqual(
        repairs.map((one) => {
          const { repair, chain } = one as { repair: string; chain: string };
          return [repair, chain];
        }),
        [
          ["kept_placed", "outside"],
          ["kept_placed", "self"],
          ["kept_placed", "outside"],
          ["below_bar", "reversed"],
          ["below_bar", "reversed"],
        ],
      );
    });

    test("the plan's heading is the report's, without trailing punctuation, and a section with none is left out", () => {
      const { outline, repairs } = settle(
        plan([
          { heading: "密码学与 P-256。", focus: "F.", items: [1] },
          { heading: "**", focus: "F.", items: [2] },
        ]),
      );
      assert.deepStrictEqual(
        outline.map((section) => [section.heading, section.entries]),
        [["密码学与 P-256", [id(1)]]],
      );
      assert.deepStrictEqual(repairs, [{ section: "**", repair: "no_heading" }]);
    });

    test("an earlier state readers may have acted on stays beside the later one with no drop record", () => {
      const { outline, superseded, repairs } = settle(
        plan([{ heading: "Both", focus: "Readers may have upgraded.", items: [1, 2] }]),
      );
      assert.deepStrictEqual(outline[0]?.entries, [id(1), id(2)]);
      assert.deepStrictEqual(superseded, []);
      assert.deepStrictEqual(repairs, []);
    });

    test("an item marked superseded by itself is written, not lost", async () => {
      const llm = scriptedLlm().answer(
        "deep",
        plan([{ heading: "Only", focus: "F.", items: [1] }], [{ n: 1, by: 1, note: "Itself." }]),
      );
      const outcome = await report.write(context(llm), input(week.slice(0, 1)));
      assert.equal(outcome.kind, "draft");
      const draft = (outcome.kind === "draft" ? outcome.draft : null) as {
        plan: { entries: string[] }[];
        superseded: unknown[];
      };
      assert.deepStrictEqual(draft.plan[0]?.entries, [id(1)]);
      assert.deepStrictEqual(draft.superseded, []);
    });
  });

  describe("every paragraph cites its own items", () => {
    test("a paragraph citing only numbers outside its section is a slip, written again", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer(
          "deep",
          leadAnswer([
            { text: "引用了本节的条目。", items: [3] },
            { text: "引用了别处的编号。", items: [1, 42] },
          ]),
        );
      const draft = await planned(llm);
      const ctx = context(llm);
      await assert.rejects(report.write(ctx, input([], draft)), (error: AppError) => {
        assert.equal(error.code, "invalid_response");
        assert.deepStrictEqual(error.details, {
          paragraphs: 2,
          uncited: 1,
          cut: 0,
          stray: 0,
          ledeCut: false,
          suspect: false,
          headline: true,
          lede: true,
          unreadable: 0,
        });
        return true;
      });
    });

    test("on the last attempt an uncited paragraph is left out and the rest is kept", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer(
          "deep",
          leadAnswer([
            { text: "引用了本节的条目。", items: [3] },
            { text: "没有引用。", items: [] },
          ]),
        );
      const draft = await planned(llm);
      const ctx = context(llm, { lastAttempt: true });
      const outcome = await report.write(ctx, input([], draft));
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(
        outcome.body.sections[0]?.paragraphs.map((one) => one.text),
        ["引用了本节的条目。"],
      );
      assert.deepStrictEqual(events(ctx, "digest.weekly.uncited_paragraphs"), [
        { section: 1, dropped: 1 },
      ]);
    });

    test("on the last attempt a section with no cited paragraph is skipped, and the next leads", async () => {
      const llm = scriptedLlm()
        .answer(
          "deep",
          plan([
            { heading: "Lead", focus: "F.", items: [3] },
            { heading: "Next", focus: "F.", items: [2] },
          ]),
        )
        .answer("deep", leadAnswer([{ text: "没有引用。", items: [9] }]))
        .answer("deep", leadAnswer([{ text: "第二节。", items: [2] }]));
      const draft = await planned(llm);
      const last = context(llm, { lastAttempt: true });
      const skipped = await report.write(last, input([], draft));
      assert.equal(skipped.kind, "draft");
      assert.deepStrictEqual(events(last, "digest.weekly.section_skipped"), [
        {
          section: 1,
          reason: "invalid",
          paragraphs: 1,
          uncited: 1,
          cut: 0,
          stray: 0,
          ledeCut: false,
          suspect: false,
          headline: true,
          lede: true,
          unreadable: 0,
        },
      ]);
      const done = await report.write(
        context(llm),
        input([], skipped.kind === "draft" ? skipped.draft : null),
      );
      assert.equal(done.kind === "issue" ? done.body.headline : null, "头条");
      assert.equal(promptOf(llm, 2)["lead"], true);
    });

    test("item numbers written into a paragraph's text are taken out of it", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
        .answer(
          "deep",
          leadAnswer([
            { text: "远程主机会自动升级到一致的版本。 [3 2", items: [3, 2] },
            { text: "订阅到限时后不再自动续写。 [2, 3,", items: [2] },
            { text: "改动写法以 `@@:` 开头。 [3", items: [3] },
          ]),
        );
      const draft = await planned(llm);
      const outcome = await report.write(context(llm), input([], draft));
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(
        outcome.body.sections[0]?.paragraphs.map((one) => one.text),
        [
          "远程主机会自动升级到一致的版本。",
          "订阅到限时后不再自动续写。",
          "改动写法以 `@@:` 开头。",
        ],
      );
    });
  });

  describe("every paragraph ends as a whole sentence", () => {
    const CUT = "沙箱命令默认不读取凭据。要全部放行，就把 `sandbox.credentials.preset` 设为";

    test("an answer the model client kept though it looked cut is tried again", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer("deep", leadAnswer([{ text: "完整的一句。", items: [3] }]), { suspect: true });
      const draft = await planned(llm);
      await assert.rejects(report.write(context(llm), input([], draft)), (error: AppError) => {
        assert.equal(error.code, "incomplete_response");
        assert.equal(error.kind, "retryable");
        return true;
      });
    });

    test("a plan the model client kept though it looked cut is tried again", async () => {
      const llm = scriptedLlm().answer(
        "deep",
        plan([{ heading: "Lead", focus: "F.", items: [3] }]),
        { suspect: true },
      );
      await assert.rejects(report.write(context(llm), input(ITEMS)), {
        code: "incomplete_response",
      });
    });

    test("a paragraph that stops mid-sentence is tried again", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer("deep", leadAnswer([{ text: CUT, items: [3] }]));
      const draft = await planned(llm);
      await assert.rejects(report.write(context(llm), input([], draft)), (error: AppError) => {
        assert.equal(error.code, "incomplete_response");
        assert.equal((error.details as { cut: number }).cut, 1);
        return true;
      });
    });

    test("on the last attempt a cut paragraph goes back to its last whole sentence, or out", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
        .answer(
          "deep",
          leadAnswer([
            { text: CUT, items: [3] },
            { text: "要全部放行，就把", items: [2] },
            { text: "第三段完整。", items: [2] },
          ]),
          { suspect: true },
        );
      const draft = await planned(llm);
      const ctx = context(llm, { lastAttempt: true });
      const outcome = await report.write(ctx, input([], draft));
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(
        outcome.body.sections[0]?.paragraphs.map((one) => one.text),
        ["沙箱命令默认不读取凭据。", "第三段完整。"],
      );
      assert.deepStrictEqual(events(ctx, "digest.weekly.cut_back"), [
        { section: 1, cut: 2, dropped: 1, suspect: true },
      ]);
    });

    test("on the last attempt a section left with no whole sentence is skipped", async () => {
      const llm = scriptedLlm()
        .answer(
          "deep",
          plan([
            { heading: "Lead", focus: "F.", items: [3] },
            { heading: "Next", focus: "F.", items: [2] },
          ]),
        )
        .answer("deep", leadAnswer([{ text: "要全部放行，就把", items: [3] }]));
      const draft = await planned(llm);
      const ctx = context(llm, { lastAttempt: true });
      const outcome = await report.write(ctx, input([], draft));
      assert.equal(outcome.kind, "draft");
      assert.equal(events(ctx, "digest.weekly.section_skipped").length, 1);
    });
  });

  describe("a slip on the last attempt", () => {
    test("on the last attempt a model slip costs the section, not the report", async () => {
      const llm = scriptedLlm()
        .answer(
          "deep",
          plan([
            { heading: "Lead", focus: "F.", items: [3] },
            { heading: "Next", focus: "F.", items: [2] },
          ]),
        )
        .fail("deep", new AppError("invalid_response", "No parsable answer"));
      const draft = await planned(llm);
      const ctx = context(llm, { lastAttempt: true });
      const outcome = await report.write(ctx, input([], draft));
      assert.equal(outcome.kind, "draft");
      assert.deepStrictEqual(events(ctx, "digest.weekly.section_skipped"), [
        { section: 1, reason: "invalid_response" },
      ]);
      const timeout = scriptedLlm().fail("deep", new AppError("timeout", "slow"));
      await assert.rejects(
        report.write(context(timeout, { lastAttempt: true }), input([], draft)),
        { code: "timeout" },
      );
    });
  });

  test("later steps write from the readings the plan saw, whatever the entries' readings become", async () => {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
      .answer("deep", {
        headline: "头条",
        lede: "开篇。",
        paragraphs: [{ text: "正文。", items: [3] }],
      });
    const ctx = context(llm);
    const first = await report.write(ctx, input(ITEMS));
    assert.equal(first.kind, "draft");
    const story = ITEMS[1];
    assert.ok(story !== undefined);
    const reread: DigestItem = {
      ...story,
      document: { ...story.document, headline: "A newer headline" },
      evidenceRef: evidenceOf("story", 2),
    };
    const done = await report.write(
      ctx,
      input([reread], first.kind === "draft" ? first.draft : null),
    );
    assert.deepStrictEqual(ctx.asked, ["story"]);
    assert.deepStrictEqual(
      done.kind === "issue" ? done.body.sections[0]?.paragraphs[0]?.refs : null,
      [{ entry: story.entry.id, label: "Headline story" }],
    );
  });

  test("a section reads at most its share of each original, and the step's total", () => {
    const items = [3, 3, 3, 3, 2, 2].map((tier, index) => ({
      item: keptOf(item(`k${index}`, tier as Tier), index + 1, "Asia/Tokyo", TEST_EPOCH),
      original: {
        title: null,
        text: "Sentence one. ".repeat(3000),
        discussion: ["Sentence one. ".repeat(200), "Sentence one. ".repeat(200)],
      },
    }));
    const read = sectionItems(items);
    const sizes = read.map(
      (one) => (one.text?.length ?? 0) + (one.discussion ?? []).join("").length,
    );
    assert.ok(sizes.reduce((a, b) => a + b, 0) <= 60_000);
    assert.ok((sizes[0] ?? 0) > (sizes[5] ?? 0));
    assert.ok(read.every((one) => one.truncated === true));
    assert.ok(read.every((one, index) => one.title === items[index]?.item.title));
    const kept = keptOf(item("a", 2), 9, "Asia/Tokyo", TEST_EPOCH);
    const short = sectionItems([
      { item: kept, original: { title: "T", text: "Short.", discussion: [] } },
    ]);
    assert.deepStrictEqual(
      [short[0]?.n, short[0]?.text, short[0]?.truncated, short[0]?.discussion],
      [9, "Short.", undefined, undefined],
    );
    const excerpt = sectionItems([
      {
        item: kept,
        original: { title: "T", text: "The start.", discussion: [], truncated: true },
      },
    ]);
    assert.equal(excerpt[0]?.truncated, true, "an excerpt the source kept is marked as one");
  });

  test("an item whose original has no text says so, so the writer has only its title and discussion", () => {
    const kept = keptOf(item("a", 2), 4, "Asia/Tokyo", TEST_EPOCH);
    const [read] = sectionItems([
      { item: kept, original: { title: "T", text: null, discussion: ["A comment."] } },
    ]);
    assert.ok(read !== undefined && "text" in read);
    assert.deepStrictEqual(
      [read.text, read.truncated, read.discussion],
      [null, undefined, ["A comment."]],
    );
    const system = sectionSystem(
      testLocale("zh-CN"),
      { readers: "r", topics: ["t"], products: [] },
      {
        index: 0,
        of: 1,
        lead: false,
      },
    );
    assert.match(system, /null when the original's text could not be read/u);
    assert.match(system, /never say what the piece shows/u);
  });

  test("a section's system prompt still keeps the prose from restating the headline", () => {
    const system = sectionSystem(
      testLocale("zh-CN"),
      { readers: "r", topics: ["t"], products: [] },
      { index: 0, of: 2, lead: true },
    );
    assert.match(system, /Never restate what the headline or a heading already says/u);
    for (const line of PLAIN_PROSE) assert.ok(system.includes(line), line);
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
    assert.match(system, /names no other section's subject/u);
    assert.match(system, /does not open by repeating the lede's opening sentence/u);
    assert.match(system, /heading is fixed/u);
    assert.doesNotMatch(system, /- heading: at most/u);
    assert.match(system, /runs at most about 60 Chinese characters/u);
    assert.match(system, /never as two numbers/u);
    assert.match(
      system,
      /they come before the length, so cut other material first and never drop one/u,
    );
  });

  test("a section answer holds one to three paragraphs", () => {
    const paragraph = { text: "段落。", items: [1] };
    assert.ok(sectionSchema.safeParse({ paragraphs: [paragraph] }).success);
    assert.ok(!sectionSchema.safeParse({ paragraphs: [] }).success);
    assert.ok(!sectionSchema.safeParse({ heading: "标题", paragraphs: [paragraph] }).success);
    assert.deepStrictEqual(Object.keys(leadSchema.shape), ["paragraphs", "headline", "lede"]);
    assert.ok(
      !sectionSchema.safeParse({
        paragraphs: Array.from({ length: 4 }, () => paragraph),
      }).success,
    );
  });

  test("the offline answers fit every step's schema and cite the weightiest item", () => {
    const offlinePlan = planSchema.parse(
      offlineIssue(JSON.parse(planPrompt(input(ITEMS), "UTC").prompt), "ja"),
    );
    assert.deepStrictEqual(offlinePlan.sections[0]?.items, [2]);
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

  test("the offline model writes a section whose only item has comments and no article text", async () => {
    const offline = answeringLlm(({ prompt }) => offlineIssue(prompt, "zh-CN"));
    const ctx = {
      ...context(scriptedLlm(), {
        originals: (key) => ({
          title: `Original title ${key}`,
          text: null,
          discussion: ["A comment."],
        }),
      }),
      llm: offline,
    };
    const { outcome } = await writeAll(ctx, [item("story", 3)]);
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.match(outcome.body.sections[0]?.paragraphs[0]?.text ?? "", /Original title story/u);
  });
});

// Pairs of a Chinese character and a letter, each pair different so the text reads as text,
// grow by two spaces each when spaced: n pairs become 4n - 1 characters.
const pairs = (n: number) =>
  Array.from(
    { length: n },
    (_, at) => `${String.fromCodePoint(0x4e00 + at)}${"abcdefghijklmnopqrstuvwxyz"[at % 26]}`,
  ).join("");

describe("review round 2", () => {
  describe("a supersession is followed to the end of its chain", () => {
    // Five releases, n 1 to 5 in the order listed.
    const week = ["a", "b", "c", "d", "e"].map((key, index) =>
      item(key, 3, { listedAt: TEST_EPOCH - (5 - index) * DAY, release: true }),
    );
    const id = (n: number, items = week) => items[n - 1]?.entry.id ?? "";

    function settle(answer: unknown, items: readonly DigestItem[] = week) {
      const ctx = context(scriptedLlm());
      const { ordered } = planPrompt(input(items), "UTC");
      const settled = settlePlan(planSchema.parse(answer), ordered, ctx.log);
      return { ...settled, repairs: events(ctx, "digest.weekly.plan_repaired") };
    }

    test("three releases each replacing the one before: the first is dropped though the plan placed it", () => {
      const { outline, superseded, repairs } = settle(
        plan(
          [{ heading: "Sync", focus: "F.", items: [1, 3] }],
          [
            { n: 1, by: 2, note: "Rolled back." },
            { n: 2, by: 3, note: "Flag removed." },
          ],
        ),
      );
      assert.deepStrictEqual(
        outline.map((section) => [section.heading, section.entries]),
        [["Sync", [id(3)]]],
      );
      assert.deepStrictEqual(
        superseded.map((one) => [one.entry, one.by]),
        [
          [id(1), id(3)],
          [id(2), id(3)],
        ],
      );
      assert.deepStrictEqual(repairs, [
        { n: 1, by: 2, final: 3, repair: "drop_wins", replacement: "placed" },
      ]);
    });

    test("a replacement the plan left unplaced still drops the placed item, and is not placed by the code", () => {
      const { outline, repairs } = settle(
        plan([{ heading: "Tool", focus: "F.", items: [1, 2] }], [{ n: 1, by: 4, note: "" }]),
      );
      assert.deepStrictEqual(outline[0]?.entries, [id(2)]);
      assert.deepStrictEqual(repairs, [
        { n: 1, by: 4, final: 4, repair: "drop_wins", replacement: "unplaced" },
      ]);
    });

    test("a correction with no original drops the story it corrects, and settles the facts unplaced", async () => {
      const items = [
        item("launch", 3, { listedAt: TEST_EPOCH - 4 * DAY }),
        item("correction", 1, { listedAt: TEST_EPOCH - 3 * DAY, evidence: false }),
        item("other", 3, { listedAt: TEST_EPOCH - 2 * DAY }),
      ];
      const answer = plan(
        [{ heading: "Launch", focus: "F.", items: [1, 3] }],
        [{ n: 1, by: 2, note: "Corrected." }],
      );
      const { outline, superseded, repairs } = settle(answer, items);
      assert.deepStrictEqual(outline[0]?.entries, [id(3, items)]);
      assert.deepStrictEqual(
        superseded.map((one) => [one.entry, one.by]),
        [[id(1, items), id(2, items)]],
      );
      assert.deepStrictEqual(repairs, [
        { n: 1, by: 2, final: 2, repair: "drop_wins", replacement: "no_original" },
      ]);
      const llm = scriptedLlm()
        .answer("deep", answer)
        .answer("deep", leadAnswer([{ text: "另一件事。", items: [3] }]));
      const ctx = context(llm);
      const { outcome } = await writeAll(ctx, items);
      assert.equal(outcome.kind, "issue");
      assert.deepStrictEqual(promptOf(llm, 1)["superseded"], [
        { title: items[0]?.entry.title, by: items[1]?.entry.title },
      ]);
      assert.deepStrictEqual(ctx.asked, ["other"]);
    });

    test("a loop, a self reference or a chain that ends outside the window is no supersession", () => {
      const { outline, superseded, repairs } = settle(
        plan(
          [{ heading: "All", focus: "F.", items: [1, 2, 3, 4, 5] }],
          [
            { n: 1, by: 2, note: "" },
            { n: 2, by: 1, note: "" },
            { n: 3, by: 4, note: "" },
            { n: 4, by: 99, note: "" },
            { n: 5, by: 5, note: "" },
          ],
        ),
      );
      assert.deepStrictEqual(
        outline[0]?.entries,
        [1, 2, 3, 4, 5].map((n) => id(n)),
      );
      assert.deepStrictEqual(superseded, []);
      assert.deepStrictEqual(repairs, [
        { n: 1, by: 2, repair: "kept_placed", chain: "reversed" },
        { n: 2, by: 1, repair: "kept_placed", chain: "reversed" },
        { n: 3, by: 4, repair: "kept_placed", chain: "outside" },
        { n: 4, by: 99, repair: "kept_placed", chain: "outside" },
        { n: 5, by: 5, repair: "kept_placed", chain: "self" },
      ]);
    });

    test("an item named by a section that is left out stays free for a later section", () => {
      const { outline, repairs } = settle(
        plan([
          { heading: "**", focus: "F.", items: [1] },
          { heading: "Usable", focus: "F.", items: [1, 2] },
        ]),
      );
      assert.deepStrictEqual(
        outline.map((section) => [section.heading, section.entries]),
        [["Usable", [id(1), id(2)]]],
      );
      assert.deepStrictEqual(repairs, [{ section: "**", repair: "no_heading" }]);
    });
  });

  describe("every text a step accepts fits the stored body", () => {
    test("a plan heading that spacing takes past the stored limit is written again", async () => {
      const llm = scriptedLlm().answer(
        "deep",
        plan([{ heading: pairs(40), focus: "F.", items: [3] }]),
      );
      await assert.rejects(report.write(context(llm), input(ITEMS)), (error: AppError) => {
        assert.equal(error.code, "invalid_response");
        assert.equal(error.kind, "retryable");
        return true;
      });
    });

    test("on the last attempt the heading is cut to fit, and the draft holds the text readers see", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: pairs(40), focus: "F.", items: [3] }]))
        .answer("deep", leadAnswer([{ text: "正文。", items: [3] }]));
      const ctx = context(llm, { lastAttempt: true });
      const first = await report.write(ctx, input(ITEMS));
      assert.equal(first.kind, "draft");
      const draft = (first.kind === "draft" ? first.draft : null) as {
        plan: { heading: string }[];
      };
      const heading = draft.plan[0]?.heading ?? "";
      assert.ok(heading.length <= 100 && heading.length >= 98, String(heading.length));
      assert.ok(spacedHan(pairs(40)).startsWith(heading));
      assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
        { section: 1, repair: "heading_shortened" },
      ]);
      const done = await report.write(
        context(llm),
        input([], first.kind === "draft" ? first.draft : null),
      );
      assert.equal(done.kind === "issue" ? done.body.sections[0]?.heading : null, heading);
    });

    test("a headline that spacing takes past the stored limit is written again, and on the last attempt the neutral headline stands in", async () => {
      const answer = {
        paragraphs: [{ text: "正文。", items: [3] }],
        headline: pairs(60),
        lede: "开篇。",
      };
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer("deep", answer)
        .answer("deep", answer);
      const draft = await planned(llm);
      await assert.rejects(report.write(context(llm), input([], draft)), {
        code: "invalid_response",
      });
      const outcome = await report.write(context(llm, { lastAttempt: true }), input([], draft));
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.equal(outcome.body.headline, "本周回顾");
      assert.equal(outcome.body.lede, null);
    });

    test("the longest heading, headline, lede and paragraphs every step accepts make a body the engine accepts", async () => {
      const paragraph = `${pairs(999)}中。`;
      const lede = `${pairs(499)}中。`;
      assert.equal(paragraph.length, 2000);
      assert.equal(lede.length, 1000);
      const heading = pairs(25);
      const headline = pairs(50);
      assert.throws(() =>
        planSchema.parse(plan([{ heading: "中".repeat(101), focus: "F.", items: [1] }])),
      );
      assert.throws(() =>
        sectionSchema.parse({ paragraphs: [{ text: `${paragraph}。`, items: [1] }] }),
      );
      assert.throws(() =>
        leadSchema.parse({
          paragraphs: [{ text: "正文。", items: [1] }],
          headline,
          lede: `${lede}。`,
        }),
      );
      const paragraphs = [3, 3, 3].map((n) => ({ text: paragraph, items: [n] }));
      const llm = scriptedLlm()
        .answer(
          "deep",
          plan([
            { heading, focus: "F.", items: [3] },
            { heading: "第二节", focus: "F.", items: [2] },
          ]),
        )
        .answer("deep", { paragraphs, headline, lede })
        .answer("deep", { paragraphs: paragraphs.map((one) => ({ ...one, items: [2] })) });
      const { outcome } = await writeAll(context(llm), ITEMS);
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      digestBodySchema.parse(outcome.body);
    });
  });

  describe("the lead's headline and lede stand on the paragraphs it keeps", () => {
    test("a lede that is blank or cleans away is a slip, written again", async () => {
      for (const lede of ["", "**"]) {
        const llm = scriptedLlm()
          .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
          .answer("deep", { paragraphs: [{ text: "正文。", items: [3] }], headline: "头条", lede });
        const draft = await planned(llm);
        await assert.rejects(report.write(context(llm), input([], draft)), {
          code: "invalid_response",
        });
      }
    });

    test("on the last attempt a lead that lost its main paragraph keeps the rest under the neutral headline, with no lede", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
        .answer("deep", {
          paragraphs: [
            { text: "本周起必须开启同步。", items: [42] },
            { text: "菜单移到了右上角。", items: [2] },
          ],
          headline: "同步成为必需",
          lede: "本周起必须开启同步。",
        });
      const draft = await planned(llm);
      const ctx = context(llm, { lastAttempt: true });
      const outcome = await report.write(ctx, input([], draft));
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.equal(outcome.body.headline, "本周回顾");
      assert.equal(outcome.body.lede, null);
      assert.deepStrictEqual(
        outcome.body.sections[0]?.paragraphs.map((one) => one.text),
        ["菜单移到了右上角。"],
      );
      assert.equal(events(ctx, "digest.weekly.lead_fallback").length, 1);
    });

    test("on the last attempt a lead whose lede was cut keeps its paragraphs under the neutral headline", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer("deep", {
          paragraphs: [{ text: "正文完整。", items: [3] }],
          headline: "头条",
          lede: "开篇完整。后半句被截",
        });
      const draft = await planned(llm);
      const outcome = await report.write(context(llm, { lastAttempt: true }), input([], draft));
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(
        [outcome.body.headline, outcome.body.lede, outcome.body.sections[0]?.paragraphs.length],
        ["本周回顾", null, 1],
      );
    });

    test("on the last attempt an intact lead keeps its own headline and lede", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer("deep", leadAnswer([{ text: "正文完整。", items: [3] }]));
      const draft = await planned(llm);
      const ctx = context(llm, { lastAttempt: true });
      const outcome = await report.write(ctx, input([], draft));
      assert.equal(outcome.kind === "issue" ? outcome.body.headline : null, "头条");
      assert.equal(outcome.kind === "issue" ? outcome.body.lede : null, "开篇。");
      assert.deepStrictEqual(events(ctx, "digest.weekly.lead_fallback"), []);
    });
  });

  describe("a value in brackets is never taken for a citation", () => {
    test("a bracketed value made of the section's item numbers reaches the reader intact", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
        .answer("deep", leadAnswer([{ text: "请把重试间隔设置为 [2, 3] 秒。", items: [3] }]));
      const { outcome } = await writeAll(context(llm), ITEMS);
      assert.equal(
        outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
        "请把重试间隔设置为 [2, 3] 秒。",
      );
    });

    test("item numbers before a clause break are written again, and left as written on the last attempt", async () => {
      const text = "默认打开（3），随后关闭。";
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
        .answer("deep", leadAnswer([{ text, items: [3] }]))
        .answer("deep", leadAnswer([{ text, items: [3] }]));
      const draft = await planned(llm);
      await assert.rejects(report.write(context(llm), input([], draft)), {
        code: "invalid_response",
      });
      const outcome = await report.write(context(llm, { lastAttempt: true }), input([], draft));
      assert.equal(
        outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
        text,
      );
    });
  });

  test("curly quotes inside code spans are made straight when the section is kept", async () => {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3] }]))
      .answer("deep", leadAnswer([{ text: "把预设设为 `“none”`，他说“好”。", items: [3] }]));
    const { outcome } = await writeAll(context(llm), ITEMS);
    assert.equal(
      outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
      '把预设设为 `"none"`，他说“好”。',
    );
  });

  describe("a code span keeps the spelling of the original it was copied from", () => {
    test("a value copied exactly stays as written, corner brackets included", async () => {
      const values = [
        '{"label":"「重要」"}',
        '{"label":"「資料『原文』」"}',
        '{"closing_delimiter":"」"}',
      ];
      const text = `把标签写成 \`${values[0]}\`，嵌套时写 \`${values[1]}\`，结束符写 \`${values[2]}\`。`;
      const shown = await writtenWith(
        text,
        values.map((value) => `Set \`${value}\`.`),
      );
      assert.equal(shown, text);
      for (const span of shown?.match(/`[^`]*`/gu) ?? []) JSON.parse(span.slice(1, -1));
    });

    test("corner brackets the model wrote for quotes are made straight when the original has that spelling", async () => {
      const shown = await writtenWith(
        "把 `sandbox.credentials.preset` 设为 `「none」`，没有 `parentSettingsBehavior: 『merge』` 时「托管设置」会关掉沙盒。",
        [
          'Set `"none"` in managed settings; without `parentSettingsBehavior: "merge"`, any setting there turns the sandbox off.',
        ],
      );
      assert.equal(
        shown,
        '把 `sandbox.credentials.preset` 设为 `"none"`，没有 `parentSettingsBehavior: "merge"` 时「托管设置」会关掉沙盒。',
      );
    });

    test("corner brackets in a span that matches no original stay as written", async () => {
      assert.equal(
        await writtenWith("把模式设为 `「auto」`，见「说明」。", ['Set `"none"`.']),
        "把模式设为 `「auto」`，见「说明」。",
      );
    });

    test("curly quotes are made straight unless the original writes them that way", async () => {
      assert.equal(
        await writtenWith("运行 `say “hi”`，再运行 `echo “ok”`。", ["Run `say “hi”` first."]),
        '运行 `say “hi”`，再运行 `echo "ok"`。',
      );
    });
  });
});

// Items listed at the same time, with no publication time.
const same = (key: string) => item(key, 3, { listedAt: TEST_EPOCH - DAY });

describe("review round 3", () => {
  describe("a supersession never points back in time", () => {
    // An installer that enabled automatic sync, and its later rollback.
    const rollout = item("rollout", 3, {
      listedAt: TEST_EPOCH - 3 * DAY,
      publishedAt: TEST_EPOCH - 4 * DAY,
      release: true,
    });
    const rollback = item("rollback", 3, {
      listedAt: TEST_EPOCH - 2 * DAY,
      publishedAt: TEST_EPOCH - 3 * DAY,
      release: true,
    });

    function settle(answer: unknown, items: readonly DigestItem[] = [rollout, rollback]) {
      const ctx = context(scriptedLlm());
      const { ordered } = planPrompt(input(items), "UTC");
      const settled = settlePlan(planSchema.parse(answer), ordered, ctx.log);
      return { ...settled, repairs: events(ctx, "digest.weekly.plan_repaired") };
    }

    test("a later release marked superseded by an earlier one keeps its place", () => {
      for (const placed of [[2], [1, 2]]) {
        const { outline, superseded, repairs } = settle(
          plan([{ heading: "Installer", focus: "F.", items: placed }], [{ n: 2, by: 1, note: "" }]),
        );
        assert.ok(outline[0]?.entries.includes(rollback.entry.id), String(placed));
        assert.deepStrictEqual(superseded, []);
        assert.deepStrictEqual(repairs, [
          { n: 2, by: 1, repair: "kept_placed", chain: "reversed" },
        ]);
      }
    });

    test("publication times decide over listing times, and a chain through a reversed record is none", () => {
      const early = item("early", 3, {
        listedAt: TEST_EPOCH - 3 * DAY,
        publishedAt: TEST_EPOCH - DAY,
      });
      const late = item("late", 3, {
        listedAt: TEST_EPOCH - 2 * DAY,
        publishedAt: TEST_EPOCH - 5 * DAY,
      });
      const last = item("last", 3, { listedAt: TEST_EPOCH - DAY });
      const { outline, repairs } = settle(
        plan(
          [{ heading: "All", focus: "F.", items: [1, 2, 3] }],
          [
            { n: 1, by: 2, note: "" },
            { n: 3, by: 1, note: "" },
          ],
        ),
        [early, late, last],
      );
      assert.equal(outline[0]?.entries.length, 3);
      assert.deepStrictEqual(
        repairs.map((one) => (one as { chain: string }).chain),
        ["reversed", "reversed"],
      );
    });

    test("a loop between items of the same time is no supersession", () => {
      const { outline, repairs } = settle(
        plan(
          [{ heading: "Both", focus: "F.", items: [1, 2] }],
          [
            { n: 1, by: 2, note: "" },
            { n: 2, by: 1, note: "" },
          ],
        ),
        [same("one"), same("two")],
      );
      assert.equal(outline[0]?.entries.length, 2);
      assert.deepStrictEqual(
        repairs.map((one) => (one as { chain: string }).chain),
        ["loop", "loop"],
      );
    });

    test("a record between items of the same time is taken as written", () => {
      const items = [same("one"), same("two")];
      const { outline } = settle(
        plan([{ heading: "Both", focus: "F.", items: [1, 2] }], [{ n: 2, by: 1, note: "" }]),
        items,
      );
      assert.deepStrictEqual(outline[0]?.entries, [items[0]?.entry.id]);
    });
  });

  describe("a lead that lost a paragraph claims nothing in its headline", () => {
    const degenerate = "本周起必须开启自动同步。".repeat(16);

    test("a paragraph the text cleaner throws away is a slip, written again", async () => {
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
        .answer("deep", {
          paragraphs: [
            { text: degenerate, items: [3] },
            { text: "菜单移到了右上角。", items: [2] },
          ],
          headline: "同步成为必需",
          lede: "本周起必须开启同步。",
        });
      const draft = await planned(llm);
      await assert.rejects(report.write(context(llm), input([], draft)), (error: AppError) => {
        assert.equal(error.code, "invalid_response");
        assert.equal((error.details as { unreadable: number }).unreadable, 1);
        return true;
      });
    });

    test("on the last attempt a lead that lost a paragraph is published under the neutral headline, with no lede", async () => {
      for (const lost of [
        { text: "本周起必须开启同步。", items: [42] },
        { text: degenerate, items: [3] },
      ]) {
        const llm = scriptedLlm()
          .answer("deep", plan([{ heading: "强制自动同步", focus: "F.", items: [3, 2] }]))
          .answer("deep", {
            paragraphs: [lost, { text: "菜单移到了右上角。", items: [2] }],
            headline: "同步成为必需",
            lede: "本周起必须开启同步。",
          });
        const draft = await planned(llm);
        const ctx = context(llm, { lastAttempt: true });
        const outcome = await report.write(ctx, input([], draft));
        assert.equal(outcome.kind, "issue");
        if (outcome.kind !== "issue") return;
        assert.equal(outcome.body.headline, "本周回顾");
        assert.equal(outcome.body.lede, null);
        assert.deepStrictEqual(
          outcome.body.sections.map((section) => [
            section.heading,
            section.paragraphs.map((one) => one.text),
          ]),
          [["强制自动同步", ["菜单移到了右上角。"]]],
        );
        assert.equal(events(ctx, "digest.weekly.lead_fallback").length, 1);
      }
    });
  });

  describe("a closed bracketed run is never deleted", () => {
    test("a closed run of item numbers where a citation goes is written again, and kept as written on the last attempt", async () => {
      const text = "请把重试间隔设置为 [2, 3]。";
      const llm = scriptedLlm()
        .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
        .answer("deep", leadAnswer([{ text, items: [3] }]))
        .answer("deep", leadAnswer([{ text, items: [3] }]));
      const draft = await planned(llm);
      await assert.rejects(report.write(context(llm), input([], draft)), {
        code: "invalid_response",
      });
      const outcome = await report.write(context(llm, { lastAttempt: true }), input([], draft));
      assert.equal(
        outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
        text,
      );
    });
  });
});

describe("review round 4", () => {
  test("a closed single item number where a citation goes is written again, and kept as written on the last attempt", async () => {
    const text = "请把重试间隔设置为 [2]。";
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
      .answer("deep", leadAnswer([{ text, items: [3] }]))
      .answer("deep", leadAnswer([{ text, items: [3] }]));
    const draft = await planned(llm);
    await assert.rejects(report.write(context(llm), input([], draft)), {
      code: "invalid_response",
    });
    const outcome = await report.write(context(llm, { lastAttempt: true }), input([], draft));
    assert.equal(
      outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
      text,
    );
  });

  test("bracketed numbers, ranges and versions reach the reader unchanged apart from spacing", async () => {
    const text =
      "把重试间隔设为 [2] 秒或 [2, 3] 秒两档，取值范围（2-5）秒，脚注 [1] 照录，适用于2.1.346及以后版本。";
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [3, 2] }]))
      .answer("deep", leadAnswer([{ text, items: [3] }]));
    const { outcome } = await writeAll(context(llm), ITEMS);
    assert.equal(
      outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null,
      spacedHan(text),
    );
    assert.match(spacedHan(text), /适用于 2\.1\.346 及以后版本/u);
  });
});

describe("review round 5", () => {
  // Twelve items, n 1 to 12 in the order listed, so item 12 exists.
  const dozen = Array.from({ length: 12 }, (_, at) =>
    item(`d${at + 1}`, 3, { listedAt: TEST_EPOCH - (13 - at) * 3_600_000 }),
  );

  async function lead(answer: unknown, lastAttempt: boolean) {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "Lead", focus: "F.", items: [12, 11] }]))
      .answer("deep", answer);
    const first = await report.write(context(llm), input(dozen));
    assert.equal(first.kind, "draft");
    const draft = first.kind === "draft" ? first.draft : null;
    return report.write(context(llm, { lastAttempt }), input([], draft));
  }

  for (const value of ["Ver. 12", "Fig. 12"]) {
    const ending = `迁移前请更新至 ${value}`;

    test(`a lede ending in ${value} is written again, and the last attempt never publishes it without its number`, async () => {
      const answer = {
        paragraphs: [{ text: "正文完整。", items: [12] }],
        headline: "头条",
        lede: ending,
      };
      await assert.rejects(lead(answer, false), { code: "incomplete_response" });
      const outcome = await lead(answer, true);
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.equal(outcome.body.lede, null);
      assert.equal(outcome.body.headline, "本周回顾");
    });

    test(`a paragraph ending in ${value} is written again, and the last attempt cuts it back to a whole sentence`, async () => {
      const answer = {
        paragraphs: [
          { text: `第一句完整。${ending}`, items: [12] },
          { text: ending, items: [11] },
        ],
        headline: "头条",
        lede: "开篇。",
      };
      await assert.rejects(lead(answer, false), { code: "incomplete_response" });
      const outcome = await lead(answer, true);
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(
        outcome.body.sections[0]?.paragraphs.map((one) => one.text),
        ["第一句完整。"],
      );
    });
  }

  test("the lede's citation check reads the cleaned text, as the paragraphs' does", async () => {
    await assert.rejects(
      lead(
        {
          paragraphs: [{ text: "正文完整。", items: [12] }],
          headline: "头条",
          lede: "请把重试间隔设置为 **[11]**。",
        },
        false,
      ),
      { code: "invalid_response" },
    );
  });

  test("a bracketed number in the headline or a heading is kept, and one where a citation goes is written again", async () => {
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "重试间隔 [2] 秒", focus: "F.", items: [12] }]))
      .answer("deep", {
        paragraphs: [{ text: "正文完整。", items: [12] }],
        headline: "重试间隔改为 [2] 秒",
        lede: "开篇。",
      });
    const { outcome } = await writeAll(context(llm), dozen);
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.equal(outcome.body.headline, "重试间隔改为 [2] 秒");
    assert.equal(outcome.body.sections[0]?.heading, "重试间隔 [2] 秒");
    const ending = scriptedLlm()
      .answer("deep", plan([{ heading: "超时上限 [30]", focus: "F.", items: [12] }]))
      .answer("deep", {
        paragraphs: [{ text: "正文完整。", items: [12] }],
        headline: "超时上限改为 [30, 60]",
        lede: "开篇。",
      });
    const last = await writeAll(context(ending), dozen);
    assert.equal(last.outcome.kind, "issue");
    if (last.outcome.kind !== "issue") return;
    assert.equal(last.outcome.body.headline, "超时上限改为 [30, 60]");
    assert.equal(last.outcome.body.sections[0]?.heading, "超时上限 [30]");
    const stray = scriptedLlm().answer(
      "deep",
      plan([{ heading: "Codex 更新 [12]", focus: "F.", items: [12] }]),
    );
    await assert.rejects(report.write(context(stray), input(dozen)), {
      code: "invalid_response",
    });
    await assert.rejects(
      lead(
        {
          paragraphs: [{ text: "正文完整。", items: [12] }],
          headline: "Codex 更新 [12]",
          lede: "开篇。",
        },
        false,
      ),
      { code: "invalid_response" },
    );
  });

  test("text the shared cleaner removes as a citation is either whole sentences or leaves the paragraph unended", async () => {
    const tail = await lead(
      {
        paragraphs: [{ text: "设置为 2 秒。来源：发布说明", items: [12] }],
        headline: "头条",
        lede: "开篇。",
      },
      false,
    );
    assert.equal(
      tail.kind === "issue" ? tail.body.sections[0]?.paragraphs[0]?.text : null,
      "设置为 2 秒。",
    );
    for (const text of ["把 source: 设为 2。", '设置为 2 秒"]']) {
      const answer = { paragraphs: [{ text, items: [12] }], headline: "头条", lede: "开篇。" };
      await assert.rejects(lead(answer, false), { code: "incomplete_response" });
      // The only section has no whole sentence left, so it is skipped and nothing is published.
      await assert.rejects(lead(answer, true), { message: /no headline or section/u });
    }
  });

  test("a closed bracketed run that ends the text loses no bracket: it is written again when it cites, and kept as written on the last attempt", async () => {
    const text = (outcome: Awaited<ReturnType<typeof lead>>) =>
      outcome.kind === "issue" ? outcome.body.sections[0]?.paragraphs[0]?.text : null;
    const value = {
      paragraphs: [{ text: "设置为 [7, 9].", items: [12] }],
      headline: "头条",
      lede: "开篇。",
    };
    assert.equal(text(await lead(value, false)), "设置为 [7, 9].");
    const cites = { ...value, paragraphs: [{ text: "设置为 [11, 12].", items: [12] }] };
    await assert.rejects(lead(cites, false), { code: "invalid_response" });
    assert.equal(text(await lead(cites, true)), "设置为 [11, 12].");
  });
});

const PRIMARY = "Tool A";
const primaryReport = weekly({ ...report.schedule, weekday: 1, primary: productOf });

// The product a test release counts for, as a deployment would name it: a release only counts
// when the test marks it, whatever its origin's label.
function productOf(entry: { readonly tags: readonly string[] }): string | undefined {
  return entry.tags.find((tag) => tag.startsWith("product:"))?.slice("product:".length);
}

// A release of `name` whose reading marks these points strong, listed `days` before the window
// closes. It counts for its product when `name` is the primary tool, or as `extra.product` says.
function release(
  key: string,
  name: string,
  days: number,
  strong: readonly string[] = [`Removed \`${key}\`. Use \`${key}-next\` instead.`],
  extra: { evidence?: boolean; product?: string | null; publishedAt?: number } = {},
): DigestItem {
  const one = item(key, 2, {
    release: true,
    listedAt: TEST_EPOCH - days * DAY,
    ...(extra.evidence === undefined ? {} : { evidence: extra.evidence }),
    ...(extra.publishedAt === undefined ? {} : { publishedAt: extra.publishedAt }),
  });
  const counted = extra.product === undefined ? (name === PRIMARY ? name : null) : extra.product;
  return {
    ...one,
    entry: {
      ...one.entry,
      origin: { name, icon: null },
      tags: counted === null ? [] : [`product:${counted}`],
    },
    document: {
      ...one.document,
      blocks: [
        {
          kind: "points",
          items: [
            ...strong.map((text) => ({ text, strong: true })),
            { text: `An ordinary point of ${key}.` },
          ],
        },
      ],
    },
  };
}

function storyItem(key: string, days: number): DigestItem {
  return item(key, 2, { listedAt: TEST_EPOCH - days * DAY });
}

async function writeWith(ctx: DigestContext, items: readonly DigestItem[]) {
  let draft: unknown = null;
  for (let step = 0; step < 20; step += 1) {
    const outcome = await primaryReport.write(ctx, input(draft === null ? items : [], draft));
    if (outcome.kind !== "draft") return outcome;
    ({ draft } = outcome);
  }
  throw new Error("The report did not finish");
}

async function planOf(llm: ScriptedLlm, items: readonly DigestItem[], lastAttempt = false) {
  const ctx = context(llm, { lastAttempt });
  const outcome = await primaryReport.write(ctx, input(items));
  assert.equal(outcome.kind, "draft");
  const draft = (outcome.kind === "draft" ? outcome.draft : null) as {
    plan: { heading: string; focus: string; entries: string[] }[];
    superseded: { entry: string; by: string }[];
    items: { entry: string; required?: boolean }[];
  };
  return { ctx, draft };
}

const id = (one: DigestItem) => one.entry.id;

interface SectionAsked {
  readonly outline: { heading: string; yours?: true }[];
  readonly superseded: { title: string; by: string }[];
  readonly items: { n: number; title: string; text: string | null }[];
  readonly lead: boolean;
}

// A model that answers the plan with `answer` and writes every section as one paragraph per item,
// citing it, keeping the section prompts it was given.
function weekWriter(answer: unknown) {
  const sections: SectionAsked[] = [];
  const llm = answeringLlm(({ prompt }) => {
    const asked = prompt as { step: string } & SectionAsked;
    if (asked.step === "plan") return answer;
    sections.push(asked);
    const paragraphs = asked.items.map((one) => ({ text: "读者须先改用新命令。", items: [one.n] }));
    return asked.lead ? { paragraphs, headline: "头条", lede: "开篇。" } : { paragraphs };
  });
  return { llm, sections };
}

interface PlanDraft {
  plan: { heading: string; focus: string; entries: string[] }[];
  superseded: { entry: string; by: string }[];
  items: { entry: string; required?: boolean }[];
}

// Every step of the report written by `weekWriter(answer)`: the plan's draft, the outcome and
// the section prompts.
async function writeWeek(
  answer: unknown,
  items: readonly DigestItem[],
  originals: (key: string) => Original | null = originalOf,
) {
  const { llm, sections } = weekWriter(answer);
  const ctx = { ...context(scriptedLlm(), { originals }), llm };
  let draft: unknown = null;
  let plannedDraft: PlanDraft | null = null;
  for (let step = 0; step < 20; step += 1) {
    const outcome = await primaryReport.write(ctx, input(draft === null ? items : [], draft));
    if (outcome.kind !== "draft") return { ctx, outcome, sections, drafted: plannedDraft };
    ({ draft } = outcome);
    plannedDraft ??= draft as PlanDraft;
  }
  throw new Error("The report did not finish");
}

const supersessions = (drafted: PlanDraft | null) =>
  drafted?.superseded.map((one) => [one.entry, one.by]);

// Whether no section prompt carried the original of the item with this key.
const neverSent = (asked: readonly SectionAsked[], key: string) =>
  asked.every((one) => one.items.every((given) => given.text !== `The original text of ${key}.`));

const daysAgo = (days: number) => TEST_EPOCH - days * DAY;

// The entries each section of an issue cites, by heading.
function citedBy(body: { sections: readonly DigestSection[] }) {
  return body.sections.map((section) => ({
    heading: section.heading,
    entries: [...new Set(section.paragraphs.flatMap((one) => one.refs.map((ref) => ref.entry)))],
  }));
}

describe("primary tools' breaking releases", () => {
  test("the plan step asks the model exactly what it asks without primary tools", async () => {
    const week = [
      release("a1", PRIMARY, 6, ["First change. Its detail.", "Second."]),
      release("b1", "Tool B", 5),
      storyItem("s1", 3),
    ];
    const answer = plan([{ heading: "Tool A 更新", focus: "A.", items: [1] }]);
    const withPrimary = scriptedLlm().answer("deep", answer);
    const without = scriptedLlm().answer("deep", answer);
    await primaryReport.write(context(withPrimary), input(week));
    await report.write(context(without), input(week));
    assert.equal(withPrimary.requests[0]?.system, without.requests[0]?.system);
    assert.equal(withPrimary.requests[0]?.prompt, without.requests[0]?.prompt);
    assert.equal(withPrimary.requests[0]?.system, planSystem(testLocale("zh-CN")));
    assert.ok(!(withPrimary.requests[0]?.prompt ?? "").includes('"breaking"'));
    assert.ok(!(withPrimary.requests[0]?.prompt ?? "").includes('"primary"'));
    assert.match(planSystem(testLocale("zh-CN")), /never drop its breaking changes/u);
  });

  test("a primary breaking release the plan left out joins its product's section, past the item limit", async () => {
    const a = Array.from({ length: 8 }, (_, at) => release(`a${at}`, PRIMARY, 6.5 - at * 0.5));
    const missed = release("a-missed", PRIMARY, 1);
    const items = [...a, missed, storyItem("s1", 0.5)];
    const llm = scriptedLlm().answer(
      "deep",
      plan([
        { heading: "Story", focus: "The story.", items: [10] },
        { heading: "Tool A 更新", focus: "Tool A's week.", items: [1, 2, 3, 4, 5, 6, 7, 8] },
      ]),
    );
    const { ctx, draft } = await planOf(llm, items);
    assert.equal(draft.plan[1]?.entries.length, 9);
    assert.equal(draft.plan[1]?.entries.at(-1), id(missed));
    assert.equal(
      draft.plan[1]?.focus,
      `Tool A's week. Also tell the breaking change in ${missed.entry.title} as what the reader must do.`,
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 9, repair: "required_placed", into: "joined" },
    ]);
    const required = draft.items.filter((one) => one.required === true).map((one) => one.entry);
    assert.deepStrictEqual(required.toSorted(), [...a, missed].map(id).toSorted());
    assert.equal(
      draft.items.find((one) => one.entry === id(items[9] as DigestItem))?.required,
      undefined,
    );
  });

  test("with no section of the product, the release gets a section of its own at the end", async () => {
    const missed = release("a1", PRIMARY, 2);
    const items = [storyItem("s1", 3), missed, storyItem("s2", 1)];
    const llm = scriptedLlm().answer(
      "deep",
      plan([
        { heading: "One", focus: "F1.", items: [1] },
        { heading: "Two", focus: "F2.", items: [3] },
      ]),
    );
    const { ctx, draft } = await planOf(llm, items);
    assert.deepStrictEqual(
      draft.plan.map((one) => one.heading),
      ["One", "Two", "Tool A 更新"],
    );
    assert.deepStrictEqual(draft.plan[2]?.entries, [id(missed)]);
    assert.match(draft.plan[2]?.focus ?? "", /breaking changes in Tool A/u);
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 2, repair: "required_placed", into: "new_section" },
    ]);
  });

  test("six sections without the product take a seventh, and the issue is written", async () => {
    const stories = Array.from({ length: 6 }, (_, at) => storyItem(`s${at}`, 6 - at * 0.5));
    const missed = release("a1", PRIMARY, 1);
    const items = [...stories, missed];
    let llm = scriptedLlm().answer(
      "deep",
      plan(stories.map((_, at) => ({ heading: `Story ${at + 1}`, focus: "F.", items: [at + 1] }))),
    );
    llm = llm.answer("deep", leadAnswer([{ text: "第一节。", items: [1] }]));
    for (let at = 1; at < 6; at += 1) {
      llm = llm.answer("deep", { paragraphs: [{ text: `第 ${at + 1} 节。`, items: [at + 1] }] });
    }
    llm = llm.answer("deep", { paragraphs: [{ text: "改用新命令。", items: [7] }] });
    const outcome = await writeWith(context(llm), items);
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.equal(outcome.body.sections.length, 7);
    assert.equal(outcome.body.sections[6]?.heading, "Tool A 更新");
    assert.doesNotThrow(() => digestBodySchema.parse(outcome.body));
  });

  test("a supersession exempts a primary release only within its own product", async () => {
    const early = release("a1", PRIMARY, 5);
    const later = release("a2", PRIMARY, 4);
    const crossed = release("a3", PRIMARY, 3);
    const other = release("b1", "Tool B", 2);
    const items = [early, later, crossed, other];
    const llm = scriptedLlm().answer(
      "deep",
      plan(
        [
          { heading: "Tool B 更新", focus: "B.", items: [4] },
          { heading: "Tool A 更新", focus: "A.", items: [2] },
        ],
        [
          { n: 1, by: 2, note: "Replaced." },
          { n: 3, by: 4, note: "Wrongly replaced." },
        ],
      ),
    );
    const { ctx, draft } = await planOf(llm, items);
    assert.deepStrictEqual(draft.plan[1]?.entries, [id(later), id(crossed)]);
    assert.deepStrictEqual(
      draft.superseded.map((one) => [one.entry, one.by]),
      [[id(early), id(later)]],
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 3, repair: "required_placed", into: "joined" },
    ]);
  });

  test("a primary breaking release with no original is logged and left out", async () => {
    const unread = release("a1", PRIMARY, 2, undefined, { evidence: false });
    const items = [storyItem("s1", 3), unread];
    const llm = scriptedLlm()
      .answer("deep", plan([{ heading: "One", focus: "F.", items: [1] }]))
      .answer("deep", leadAnswer([{ text: "第一节。", items: [1] }]));
    const ctx = context(llm);
    const outcome = await writeWith(ctx, items);
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.equal(outcome.body.sections.length, 1);
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 2, repair: "required_unreadable" },
    ]);
  });

  test("another tool's breaking release, and every release without the option, stay where the plan put them", async () => {
    const other = release("b1", "Tool B", 2);
    const llm = scriptedLlm().answer("deep", plan([{ heading: "One", focus: "F.", items: [1] }]));
    const { ctx, draft } = await planOf(llm, [storyItem("s1", 3), other]);
    assert.equal(draft.plan.length, 1);
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), []);
    const primary = release("a1", PRIMARY, 2);
    const plain = scriptedLlm().answer("deep", plan([{ heading: "One", focus: "F.", items: [1] }]));
    const first = await report.write(context(plain), input([storyItem("s1", 3), primary]));
    assert.equal(first.kind, "draft");
    const kept = (first.kind === "draft" ? first.draft : null) as { plan: unknown[] };
    assert.equal(kept.plan.length, 1);
  });

  test("a section that leaves a required release uncited is written again, and kept with a warning on the last attempt", async () => {
    const required = release("a1", PRIMARY, 3);
    const items = [required, storyItem("s1", 2)];
    const sections = plan([{ heading: "Tool A 更新", focus: "A.", items: [1, 2] }]);
    const uncited = leadAnswer([{ text: "只写了故事。", items: [2] }]);
    const draftLlm = scriptedLlm().answer("deep", sections);
    const { draft } = await planOf(draftLlm, items);
    const again = scriptedLlm().answer("deep", uncited);
    await assert.rejects(primaryReport.write(context(again), input([], draft)), {
      code: "invalid_response",
    });
    const last = scriptedLlm().answer("deep", uncited);
    const ctx = context(last, { lastAttempt: true });
    const outcome = await primaryReport.write(ctx, input([], draft));
    assert.equal(outcome.kind, "issue");
    assert.deepStrictEqual(events(ctx, "digest.weekly.required_uncited"), [
      { section: 1, uncited: [id(required)] },
    ]);
  });

  test("a release a later one rolled back is told by the later one, placed in its stead", async () => {
    const removed = release("a1", PRIMARY, 5, ["Removed `old-cmd`. Use `new-cmd` instead."]);
    const story = storyItem("s1", 4);
    const restored = release("a2", PRIMARY, 3, []);
    const { ctx, outcome, sections, drafted } = await writeWeek(
      plan(
        [{ heading: "Story", focus: "F.", items: [2] }],
        [{ n: 1, by: 3, note: "Rolled back." }],
      ),
      [removed, story, restored],
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(outcome.body), [
      { heading: "Story", entries: [id(story)] },
      { heading: "Tool A 更新", entries: [id(restored)] },
    ]);
    assert.ok(
      sections.every((one) =>
        one.items.every((asked) => asked.text !== "The original text of a1."),
      ),
    );
    assert.deepStrictEqual(sections[1]?.superseded, [
      { title: removed.entry.title, by: restored.entry.title },
    ]);
    assert.deepStrictEqual(
      drafted?.items.filter((one) => one.required === true).map((one) => one.entry),
      [id(restored)],
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 3, repair: "required_placed", into: "new_section", superseding: [1] },
    ]);
  });

  test("a newer release listed before the older one it replaces is placed alone", async () => {
    const story = storyItem("s1", 5);
    const newer = release("a2", PRIMARY, 4, undefined, { publishedAt: TEST_EPOCH - 2 * DAY });
    const older = release("a1", PRIMARY, 3, undefined, { publishedAt: TEST_EPOCH - 5 * DAY });
    const { ctx, outcome, drafted } = await writeWeek(
      plan([{ heading: "Story", focus: "F.", items: [1] }], [{ n: 3, by: 2, note: "Newer." }]),
      [story, newer, older],
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(outcome.body), [
      { heading: "Story", entries: [id(story)] },
      { heading: "Tool A 更新", entries: [id(newer)] },
    ]);
    assert.deepStrictEqual(
      drafted?.superseded.map((one) => [one.entry, one.by]),
      [[id(older), id(newer)]],
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 2, repair: "required_placed", into: "new_section", superseding: [3] },
    ]);
  });

  test("a release whose replacement has no original stays superseded, and is logged", async () => {
    const story = storyItem("s1", 5);
    const removed = release("a1", PRIMARY, 4);
    const unread = release("a2", PRIMARY, 3, [], { evidence: false });
    const { ctx, outcome, drafted } = await writeWeek(
      plan([{ heading: "Story", focus: "F.", items: [1] }], [{ n: 2, by: 3, note: "Replaced." }]),
      [story, removed, unread],
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(outcome.body), [{ heading: "Story", entries: [id(story)] }]);
    assert.deepStrictEqual(
      drafted?.superseded.map((one) => [one.entry, one.by]),
      [[id(removed), id(unread)]],
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 2, by: 3, repair: "required_final_unreadable" },
    ]);
  });

  test("a section shared with others, or the lead, keeps its heading, and the release gets its own section", async () => {
    const story = storyItem("s1", 6);
    const placed = release("a1", PRIMARY, 5);
    const other = release("b1", "Tool B", 4);
    const missed = release("a2", PRIMARY, 3);
    const items = [story, placed, other, missed];
    const shared = await writeWeek(
      plan([
        { heading: "Story", focus: "F.", items: [1] },
        { heading: "编码工具破坏性变更", focus: "Breaking changes.", items: [2, 3] },
      ]),
      items,
    );
    assert.equal(shared.outcome.kind, "issue");
    if (shared.outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(shared.outcome.body), [
      { heading: "Story", entries: [id(story)] },
      { heading: "编码工具破坏性变更", entries: [id(placed), id(other)] },
      { heading: "Tool A 更新", entries: [id(missed)] },
    ]);
    assert.equal(shared.drafted?.plan[1]?.focus, "Breaking changes.");
    const leading = await writeWeek(
      plan([
        { heading: "Tool A 移除旧命令", focus: "Lead.", items: [2] },
        { heading: "Story", focus: "F.", items: [1] },
      ]),
      items,
    );
    assert.equal(leading.outcome.kind, "issue");
    if (leading.outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(leading.outcome.body), [
      { heading: "Tool A 移除旧命令", entries: [id(placed)] },
      { heading: "Story", entries: [id(story)] },
      { heading: "Tool A 更新", entries: [id(missed)] },
    ]);
    assert.equal(leading.drafted?.plan[0]?.focus, "Lead.");
    assert.deepStrictEqual(events(leading.ctx, "digest.weekly.plan_repaired"), [
      { n: 4, repair: "required_placed", into: "new_section" },
    ]);
  });

  test("a section of the product's releases alone, past the lead, takes the release under the product's heading", async () => {
    const story = storyItem("s1", 6);
    const placed = release("a1", PRIMARY, 5);
    const missed = release("a2", PRIMARY, 3);
    const { ctx, outcome } = await writeWeek(
      plan([
        { heading: "Story", focus: "F.", items: [1] },
        { heading: "Tool A 移除旧命令", focus: "Removal.", items: [2] },
      ]),
      [story, placed, missed],
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(outcome.body), [
      { heading: "Story", entries: [id(story)] },
      { heading: "Tool A 更新", entries: [id(placed), id(missed)] },
    ]);
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 3, repair: "required_placed", into: "joined" },
    ]);
  });

  test("a release under the tool's label that the deployment does not count neither exempts nor takes one", async () => {
    const story = storyItem("s1", 6);
    const early = release("a1", PRIMARY, 5);
    const app = release("c1", PRIMARY, 4, undefined, { product: null });
    const missed = release("a2", PRIMARY, 3);
    const { ctx, outcome, drafted } = await writeWeek(
      plan(
        [
          { heading: "Story", focus: "F.", items: [1] },
          { heading: "Tool A 应用", focus: "The app.", items: [3] },
        ],
        [{ n: 2, by: 3, note: "Replaced." }],
      ),
      [story, early, app, missed],
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(outcome.body), [
      { heading: "Story", entries: [id(story)] },
      { heading: "Tool A 应用", entries: [id(app)] },
      { heading: "Tool A 更新", entries: [id(early), id(missed)] },
    ]);
    assert.deepStrictEqual(drafted?.superseded, []);
    assert.deepStrictEqual(
      drafted?.items.filter((one) => one.required === true).map((one) => one.entry),
      [id(early), id(missed)],
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
      { n: 2, repair: "required_placed", into: "new_section" },
      { n: 4, repair: "required_placed", into: "new_section" },
    ]);
  });

  test("a product that would take a thirteenth section is logged and left out", async () => {
    const stories = Array.from({ length: 6 }, (_, at) => storyItem(`s${at}`, 6.5 - at * 0.25));
    const tools = Array.from({ length: 7 }, (_, at) =>
      release(`p${at}`, `Tool P${at}`, 4 - at * 0.25, undefined, { product: `Tool P${at}` }),
    );
    const { ctx, outcome } = await writeWeek(
      plan(stories.map((_, at) => ({ heading: `Story ${at + 1}`, focus: "F.", items: [at + 1] }))),
      [...stories, ...tools],
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.equal(outcome.body.sections.length, 12);
    assert.doesNotThrow(() => digestBodySchema.parse(outcome.body));
    assert.deepStrictEqual(
      outcome.body.sections.slice(6).map((one) => one.heading),
      tools.slice(0, 6).map((_, at) => `Tool P${at} 更新`),
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired").at(-1), {
      n: 13,
      repair: "required_no_room",
    });
  });

  test("a required release whose original cannot be read when its section is written is logged", async () => {
    const story = storyItem("s1", 6);
    const unread = release("a1", PRIMARY, 5);
    const read = release("a2", PRIMARY, 4);
    const { ctx, outcome } = await writeWeek(
      plan([
        { heading: "Story", focus: "F.", items: [1] },
        { heading: "Tool A 更新", focus: "A.", items: [2, 3] },
      ]),
      [story, unread, read],
      (key) => (key === "a1" ? null : originalOf(key)),
    );
    assert.equal(outcome.kind, "issue");
    if (outcome.kind !== "issue") return;
    assert.deepStrictEqual(citedBy(outcome.body)[1]?.entries, [id(read)]);
    assert.deepStrictEqual(events(ctx, "digest.weekly.required_unread"), [
      { section: 2, entries: [id(unread)] },
    ]);
  });

  test("a section the last attempt drops whole logs the required releases it held", async () => {
    const story = storyItem("s1", 6);
    const required = release("a1", PRIMARY, 5);
    const llm = scriptedLlm()
      .answer(
        "deep",
        plan([
          { heading: "Story", focus: "F.", items: [1] },
          { heading: "Tool A 更新", focus: "A.", items: [2] },
        ]),
      )
      .answer("deep", leadAnswer([{ text: "第一节。", items: [1] }]))
      .answer("deep", { paragraphs: [{ text: "改用新命令", items: [2] }] });
    const ctx = context(llm, { lastAttempt: true });
    const outcome = await writeWith(ctx, [story, required]);
    assert.equal(outcome.kind, "issue");
    assert.deepStrictEqual(events(ctx, "digest.weekly.required_uncited"), [
      { section: 2, uncited: [id(required)] },
    ]);
  });

  describe("a chain that passes through another product", () => {
    const story = storyItem("s1", 7);
    const moved = release("a1", PRIMARY, 6, ["Move your credentials into `new.json`."]);
    const rolledBack = release("a2", PRIMARY, 5, []);
    const app = release("c1", PRIMARY, 4, undefined, { product: null });
    const other = release("c2", PRIMARY, 3, undefined, { product: null });
    const sections = [
      { heading: "Story", focus: "F.", items: [1] },
      { heading: "Tool A 应用", focus: "The app.", items: [4] },
    ];
    test("a rollback later marked superseded by another product still stands for what it rolled back", async () => {
      const {
        ctx,
        outcome,
        sections: asked,
        drafted,
      } = await writeWeek(
        plan(sections, [
          { n: 2, by: 3, note: "Rolled back." },
          { n: 3, by: 4, note: "Wrongly replaced." },
        ]),
        [story, moved, rolledBack, app],
      );
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(citedBy(outcome.body), [
        { heading: "Story", entries: [id(story)] },
        { heading: "Tool A 应用", entries: [id(app)] },
        { heading: "Tool A 更新", entries: [id(rolledBack)] },
      ]);
      assert.ok(neverSent(asked, "a1"));
      assert.deepStrictEqual(supersessions(drafted), [[id(moved), id(rolledBack)]]);
      assert.deepStrictEqual(
        drafted?.items.filter((one) => one.required === true).map((one) => one.entry),
        [id(rolledBack)],
      );
      assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
        { n: 3, repair: "required_placed", into: "new_section", superseding: [2] },
      ]);
    });

    test("a chain through another product and back ends at the later release of the product", async () => {
      const back = release("a3", PRIMARY, 3, []);
      const {
        outcome,
        sections: asked,
        drafted,
      } = await writeWeek(
        plan(
          [
            { heading: "Story", focus: "F.", items: [1] },
            { heading: "Tool A 应用", focus: "The app.", items: [3] },
          ],
          [
            { n: 2, by: 3, note: "Moved to the app." },
            { n: 3, by: 4, note: "Back to the tool." },
          ],
        ),
        [story, moved, app, back],
      );
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(citedBy(outcome.body).at(-1), {
        heading: "Tool A 更新",
        entries: [id(back)],
      });
      assert.ok(neverSent(asked, "a1"));
      assert.deepStrictEqual(supersessions(drafted), [
        [id(moved), id(back)],
        [id(app), id(back)],
      ]);
    });

    test("a rollback followed by two links through other products still stands for what it rolled back", async () => {
      const {
        outcome,
        sections: asked,
        drafted,
      } = await writeWeek(
        plan(sections, [
          { n: 2, by: 3, note: "Rolled back." },
          { n: 3, by: 4, note: "Wrongly replaced." },
          { n: 4, by: 5, note: "Replaced." },
        ]),
        [story, moved, rolledBack, app, other],
      );
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(citedBy(outcome.body).at(-1), {
        heading: "Tool A 更新",
        entries: [id(rolledBack)],
      });
      assert.ok(neverSent(asked, "a1"));
      assert.deepStrictEqual(supersessions(drafted), [
        [id(moved), id(rolledBack)],
        [id(app), id(other)],
      ]);
    });

    test("a replacement that joins a section is told as the current state", async () => {
      const placed = release("a0", PRIMARY, 6.5);
      const { drafted } = await writeWeek(
        plan(
          [
            { heading: "Story", focus: "F.", items: [1] },
            { heading: "Tool A 移除旧命令", focus: "Removal.", items: [2] },
          ],
          [{ n: 3, by: 4, note: "Rolled back." }],
        ),
        [story, placed, moved, rolledBack],
      );
      assert.equal(drafted?.plan[1]?.heading, "Tool A 更新");
      assert.equal(
        drafted?.plan[1]?.focus,
        `Removal. Also tell the current state in ${rolledBack.entry.title} and any action it still requires.`,
      );
    });
  });

  test("a product name that is blank counts as no product", async () => {
    const blank = release("b1", "Tool B", 3, undefined, { product: " " });
    const { ctx, drafted } = await writeWeek(
      plan([{ heading: "Story", focus: "F.", items: [1] }]),
      [storyItem("s1", 4), blank],
    );
    assert.deepStrictEqual(
      drafted?.plan.map((one) => one.heading),
      ["Story"],
    );
    assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), []);
  });

  describe("the release that stands for another is chosen by time, not by its place in the chain", () => {
    test("an older release reached through an undated item never stands for a newer one", async () => {
      const story = storyItem("s1", 6.5);
      const migrated = release("a1", PRIMARY, 4, ["Move your credentials into `new.json`."], {
        publishedAt: daysAgo(4.5),
      });
      const submission = storyItem("x1", 3);
      const older = release("a2", PRIMARY, 2, [], { publishedAt: daysAgo(6) });
      const app = release("c1", PRIMARY, 1, undefined, {
        product: null,
        publishedAt: daysAgo(1.5),
      });
      const {
        ctx,
        outcome,
        sections: asked,
        drafted,
      } = await writeWeek(
        plan(
          [
            { heading: "Story", focus: "F.", items: [1] },
            { heading: "Tool A 应用", focus: "The app.", items: [5] },
          ],
          [
            { n: 2, by: 3, note: "Followed up." },
            { n: 3, by: 4, note: "Answered." },
            { n: 4, by: 5, note: "Replaced." },
          ],
        ),
        [story, migrated, submission, older, app],
      );
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(citedBy(outcome.body), [
        { heading: "Story", entries: [id(story)] },
        { heading: "Tool A 应用", entries: [id(app)] },
        { heading: "Tool A 更新", entries: [id(migrated)] },
      ]);
      assert.ok(neverSent(asked, "a2"));
      assert.deepStrictEqual(supersessions(drafted), [
        [id(submission), id(app)],
        [id(older), id(app)],
      ]);
      assert.deepStrictEqual(
        drafted?.items.filter((one) => one.required === true).map((one) => one.entry),
        [id(migrated)],
      );
      assert.deepStrictEqual(events(ctx, "digest.weekly.plan_repaired"), [
        { n: 2, repair: "required_placed", into: "new_section" },
      ]);
    });

    test("of two later releases in the chain, the later published stands, wherever it sits", async () => {
      const story = storyItem("s1", 6.5);
      const first = release("a1", PRIMARY, 5.5, undefined, { publishedAt: daysAgo(6) });
      const dayFive = release("a2", PRIMARY, 5, [], { publishedAt: daysAgo(2) });
      const submission = storyItem("x1", 4);
      const dayThree = release("a3", PRIMARY, 3, [], { publishedAt: daysAgo(4) });
      const {
        outcome,
        sections: asked,
        drafted,
      } = await writeWeek(
        plan(
          [{ heading: "Story", focus: "F.", items: [1] }],
          [
            { n: 2, by: 3, note: "Replaced." },
            { n: 3, by: 4, note: "Followed up." },
            { n: 4, by: 5, note: "Answered." },
          ],
        ),
        [story, first, dayFive, submission, dayThree],
      );
      assert.equal(outcome.kind, "issue");
      if (outcome.kind !== "issue") return;
      assert.deepStrictEqual(citedBy(outcome.body).at(-1), {
        heading: "Tool A 更新",
        entries: [id(dayFive)],
      });
      assert.ok(neverSent(asked, "a1") && neverSent(asked, "a3"));
      assert.deepStrictEqual(supersessions(drafted), [
        [id(first), id(dayFive)],
        [id(submission), id(dayThree)],
      ]);
    });
  });
});
