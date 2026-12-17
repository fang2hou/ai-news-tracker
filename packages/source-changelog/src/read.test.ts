import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BRIEF,
  BRIEF_LENGTHS,
  LANGUAGE_NAMES,
  hardLimit,
  outputLanguage,
} from "@tracker/editorial";
import { documentSchema, promptHash } from "@tracker/engine";
import type { Entry, LocaleId } from "@tracker/engine";
import { manualClock, memoryBlobs } from "@tracker/engine/memory";
import {
  fakeFetch,
  pollContext,
  readContext,
  recordingEntries,
  recordingLogger,
  scriptedLlm,
  testLocale,
} from "@tracker/engine/testing";
import { AppError, isAppError, sha256Hex } from "@tracker/kernel";

import { page, parseConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import { categoryLabel } from "./labels.ts";
import { pollChangelog } from "./poll.ts";
import { MAX_POINTS, PROSE_LIMITS, releasePrompt, responseSchema, systemPrompt } from "./prompt.ts";
import { originalRelease, readRelease } from "./read.ts";

const PAGE = "https://code.claude.com/docs/en/changelog";
const config = parseConfig({
  watch: [page("claude-code", { label: "Claude Code", pageUrl: PAGE, fetchUrl: `${PAGE}.md` })],
});
const notesFixture = readFileSync(new URL("../fixtures/claude-code.md", import.meta.url), "utf8");

// The prompt's version. A change to the system text, the writing rules it includes or the
// response schema must show up here as a deliberate diff.
const GOLDEN_PROMPT_HASH = "43bd4a068d8b33224b5eef55de1a8d6eda56a963dcbfb53231197aa4e27a41fd";

async function release() {
  const clock = manualClock(Date.UTC(2026, 11, 1, 9));
  const blobs = memoryBlobs();
  const entries = recordingEntries<Facts>({ source: "changelog", clock });
  const fetch = fakeFetch({ [`${PAGE}.md`]: { body: notesFixture } });
  await pollChangelog(
    pollContext<Facts>({ source: "changelog", clock, fetch, blobs, entries }),
    config,
  );
  const [entry] = entries.list();
  assert.ok(entry !== undefined);
  return { entry: entry as Entry, facts: entry.facts, blobs };
}

function read(
  entry: Entry,
  blobs: ReturnType<typeof memoryBlobs>,
  answer: unknown,
  locale: LocaleId = "en",
) {
  const llm = scriptedLlm().answer("deep", answer, {
    model: "test/deep",
    usage: { inputTokens: 10, outputTokens: 5 },
  });
  const log = recordingLogger();
  const ctx = readContext({ source: "changelog", blobs, llm, log, locale: testLocale(locale) });
  return { llm, log, outcome: readRelease(ctx, config, entry) };
}

const point = (category: string, text: string, isProtected = category === "breaking") => ({
  category,
  protected: isProtected,
  text,
  implication: null,
});

const reading = {
  summary:
    "Version 2.1.333 adds REVIEW.md support to `/code-review` and lets one workflow agent stop.",
  points: [
    {
      category: "fix",
      protected: false,
      text: "Fixed a stall in long sessions.",
      implication: null,
    },
    {
      category: "new",
      protected: false,
      text: "Local reviews follow the root REVIEW.md on the default branch.",
      implication: "Teams can steer `/code-review` from one file.",
    },
    {
      category: "breaking",
      protected: true,
      text: "Removed the legacy `--old` flag.",
      implication: null,
    },
  ],
  impact: 2,
};

test("a reading becomes a document from the closed block vocabulary", async () => {
  const { entry, facts, blobs } = await release();
  const { llm, log, outcome } = read(entry, blobs, reading);
  const result = await outcome;
  assert.equal(result.kind, "document");
  assert.ok(result.kind === "document");
  assert.deepEqual(result.document, {
    headline: "Claude Code 2.1.333",
    summary: reading.summary,
    blocks: [
      {
        kind: "points",
        title: "What changes",
        items: [
          { text: "Removed the legacy `--old` flag.", label: "Breaking", mark: "⚠️", strong: true },
          {
            text: "Local reviews follow the root REVIEW.md on the default branch.",
            note: "Teams can steer `/code-review` from one file.",
            label: "New",
            mark: "✨",
          },
          { text: "Fixed a stall in long sessions.", label: "Fixed", mark: "🔧" },
        ],
      },
    ],
    links: { source: PAGE },
  });
  assert.deepEqual(result.judgment, { impact: 2 });
  assert.equal(result.model, "test/deep");
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 5 });
  assert.equal(result.evidenceRef, facts.notesRef);
  const stored = (await blobs.get(facts.notesRef)) ?? new Uint8Array();
  assert.deepEqual(originalRelease(stored), {
    title: null,
    text: new TextDecoder().decode(stored),
    discussion: [],
  });

  assert.equal(llm.requests.length, 1);
  const [request] = llm.requests;
  assert.ok(request !== undefined);
  assert.equal(request.role, "deep");
  assert.ok(request.system.includes(testLocale("en").writingRules));
  const notes = new TextDecoder().decode((await blobs.get(facts.notesRef)) ?? new Uint8Array());
  assert.equal(
    request.prompt,
    releasePrompt({
      product: "Claude Code",
      title: "Claude Code 2.1.333",
      surface: null,
      version: "2.1.333",
      notes,
    }),
  );
  assert.ok(request.prompt.includes("Added REVIEW\\\\.md support"));
  assert.equal(result.inputHash, await sha256Hex(notes));
  assert.equal(result.inputHash, facts.notesHash);
  assert.equal(result.promptHash, await promptHash(request.system, responseSchema));
  assert.deepEqual(log.records, []);
});

test("the point cap keeps every protected point and the model's first ordinary ones, then groups by category", async () => {
  const { entry, blobs } = await release();
  const ranked = Array.from({ length: MAX_POINTS + 3 }, (_, index) =>
    point(index === 1 ? "fix" : index === MAX_POINTS ? "breaking" : "new", `Point ${index + 1}.`),
  );
  const result = await read(entry, blobs, { ...reading, points: ranked }).outcome;
  assert.ok(result.kind === "document");
  const points = result.document.blocks[0];
  assert.ok(points?.kind === "points");
  assert.equal(points.items.length, MAX_POINTS + 1);
  const others = ranked.filter((one) => one.category !== "breaking").slice(0, MAX_POINTS);
  assert.deepEqual(
    points.items.map((item) => item.text),
    [
      ...ranked.filter((one) => one.category === "breaking"),
      ...others.filter((one) => one.category === "new"),
      ...others.filter((one) => one.category === "fix"),
    ].map((one) => one.text),
  );
  assert.equal(points.items[0]?.strong, true, "a breaking point past the cap is kept");
});

test("eleven breaking points are all kept, past the cap", async () => {
  const { entry, blobs } = await release();
  const breaking = Array.from({ length: MAX_POINTS + 1 }, (_, index) =>
    point("breaking", `Breaking ${index + 1}.`),
  );
  const result = await read(entry, blobs, { ...reading, impact: 3, points: breaking }).outcome;
  assert.ok(result.kind === "document");
  const points = result.document.blocks[0];
  assert.ok(points?.kind === "points");
  assert.deepEqual(
    points.items.map((item) => item.text),
    breaking.map((one) => one.text),
  );
});

test("a required action under another category survives the cap beside six breaking points", async () => {
  const { entry, blobs } = await release();
  const answer = [
    ...Array.from({ length: 6 }, (_, index) => point("breaking", `Breaking ${index + 1}.`)),
    ...Array.from({ length: 5 }, (_, index) => point("new", `Capability ${index + 1}.`)),
    point("change", "Move `auth.legacy` to `auth.mode` before updating.", true),
    point("fix", "Fixed the token fallback; rerun `tool login` once.", true),
  ];
  const result = await read(entry, blobs, { ...reading, impact: 3, points: answer }).outcome;
  assert.ok(result.kind === "document");
  const points = result.document.blocks[0];
  assert.ok(points?.kind === "points");
  assert.deepEqual(
    points.items.map((item) => item.text).toSorted(),
    answer.map((one) => one.text).toSorted(),
  );
  assert.equal(
    points.items.find((item) => item.text.startsWith("Fixed"))?.label,
    categoryLabel("en", "fix"),
    "a protected point keeps its own category",
  );
  // The flag only steers the cap: stored documents keep the shape they had, with no new field.
  assert.ok(points.items.every((item) => !Object.hasOwn(item, "protected")));
  assert.ok(documentSchema.safeParse(result.document).success);
});

test("the points title and category labels follow the deployment locale", async () => {
  const { entry, blobs } = await release();
  for (const [locale, title, labels] of [
    ["ja", "何が変わるか", ["破壊的変更", "追加", "修正"]],
    ["zh-CN", "有哪些变化", ["破坏性变更", "新增", "修复"]],
    ["en", "What changes", ["Breaking", "New", "Fixed"]],
  ] as const) {
    const result = await read(entry, blobs, reading, locale).outcome;
    assert.ok(result.kind === "document");
    const points = result.document.blocks[0];
    assert.ok(points?.kind === "points");
    assert.equal(points.title, title);
    assert.deepEqual(
      points.items.map((item) => item.label),
      labels,
    );
  }
});

test("hostile model prose is cleaned before it enters the document", async () => {
  const { entry, blobs } = await release();
  const result = await read(entry, blobs, {
    summary: "## **New** [review mode](https://evil.test/x) for <@123> @everyone [1]",
    points: [
      {
        category: "new",
        protected: false,
        text: "https://evil.test/only-a-link",
        implication: null,
      },
      {
        category: "change",
        protected: false,
        text: "<b>Hooks</b> run in *parallel* now.\u202e",
        implication: "Faster turns. Source: https://evil.test",
      },
    ],
    impact: 1,
  }).outcome;
  assert.ok(result.kind === "document");
  assert.equal(result.document.summary, "New review mode for everyone");
  assert.deepEqual(result.document.blocks, [
    {
      kind: "points",
      title: "What changes",
      items: [
        { text: "Hooks run in parallel now.", note: "Faster turns.", label: "Changed", mark: "🔄" },
      ],
    },
  ]);
  assert.equal(result.document.links.source, PAGE);
});

test("prose past its length keeps its whole leading sentences, never a cut clause", async () => {
  const { entry, blobs } = await release();
  const summary =
    "Auto-compact starts at about 400K tokens on most 1M models. `/model` gains a search box, and `/config` adds an Auto-compact window row. In VS Code the diff view moves and the open file is attached on start.";
  const text =
    "Auto-compact now starts at about 400K tokens on most 1M-context models instead of near the window's end. Long sessions compact earlier and keep more headroom. The old threshold is no longer available.";
  const implication =
    "Long sessions keep their context for less time. Expect a compaction sooner than before.";
  const result = await read(entry, blobs, {
    summary,
    points: [{ category: "change", protected: false, text, implication }],
    impact: 2,
  }).outcome;
  assert.ok(result.kind === "document");
  const [points] = result.document.blocks;
  assert.ok(points?.kind === "points");
  const fitted = [
    [summary, result.document.summary, PROSE_LIMITS.summary],
    [text, points.items[0]?.text ?? "", PROSE_LIMITS.point],
  ] as const;
  assert.equal(
    result.document.summary,
    "Auto-compact starts at about 400K tokens on most 1M models. `/model` gains a search box, and `/config` adds an Auto-compact window row.",
  );
  for (const [written, kept, limit] of fitted) {
    assert.ok(written.length > limit && kept.length <= limit && written.startsWith(kept), kept);
    assert.ok(kept.endsWith("."), kept);
  }
  assert.equal(points.items[0]?.note, implication);
});

test("prose the cleaner empties is a model slip, read again rather than stored", async () => {
  const { entry, blobs } = await release();
  await assert.rejects(
    read(entry, blobs, {
      summary: "https://evil.test",
      points: [{ category: "new", protected: false, text: "Real point.", implication: null }],
      impact: 2,
    }).outcome,
    (error) => isAppError(error) && error.code === "invalid_response" && error.kind === "retryable",
  );
});

test("a release with nothing for an engineer twice in a row is the nothing outcome", async () => {
  const { entry, blobs } = await release();
  for (const answer of [
    { ...reading, impact: 0 },
    { ...reading, points: [], impact: 1 },
  ]) {
    const llm = scriptedLlm()
      .answer("deep", answer, { model: "test/first", usage: { inputTokens: 10, outputTokens: 5 } })
      .answer("deep", answer, {
        model: "test/second",
        usage: { inputTokens: 10, outputTokens: 7 },
      });
    const log = recordingLogger();
    const result = await readRelease(readContext({ blobs, llm, log }), config, entry);
    assert.deepEqual(
      {
        kind: result.kind,
        reason: result.kind === "nothing" ? result.reason : null,
        model: result.model,
        usage: result.usage,
      },
      {
        kind: "nothing",
        reason: "no_engineer_facing_change",
        model: "test/second",
        usage: { inputTokens: 20, outputTokens: 12 },
      },
    );
    assert.equal(llm.requests.length, 2);
    assert.equal(llm.requests[1]?.prompt, llm.requests[0]?.prompt);
    assert.deepEqual(
      log.records.map((record) => record.event),
      ["changelog.nothing_rechecked"],
    );
  }
});

test("a nothing answer the second answer contradicts gives way to its document", async () => {
  const { entry, blobs } = await release();
  const llm = scriptedLlm()
    .answer("deep", { ...reading, points: [], impact: 0 }, { model: "test/first" })
    .answer("deep", reading, { model: "test/second" });
  const log = recordingLogger();
  const result = await readRelease(readContext({ blobs, llm, log }), config, entry);
  assert.ok(result.kind === "document");
  assert.equal(result.model, "test/second");
  assert.deepEqual(result.judgment, { impact: 2 });
  assert.deepEqual(
    log.records.map((record) => record.event),
    ["changelog.nothing_rechecked", "changelog.nothing_overturned"],
  );
});

test("a failed second answer fails the read, so it is read again rather than discarded", async () => {
  const { entry, blobs } = await release();
  const error = new AppError("timeout", "slow");
  const llm = scriptedLlm()
    .answer("deep", { ...reading, impact: 0 })
    .fail("deep", error);
  await assert.rejects(
    readRelease(readContext({ blobs, llm }), config, entry),
    (thrown) => thrown === error,
  );
});

test("a model failure passes through with its kind", async () => {
  const { entry, blobs } = await release();
  for (const error of [
    new AppError("rate_limited", "slow down"),
    new AppError("invalid_response", "not JSON"),
    new AppError("unauthorized", "bad key"),
  ]) {
    const llm = scriptedLlm().fail("deep", error);
    const ctx = readContext({ source: "changelog", blobs, llm });
    await assert.rejects(readRelease(ctx, config, entry), (thrown) => thrown === error);
  }
  const llm = scriptedLlm().answer("deep", { ...reading, summary: "x".repeat(400) });
  await assert.rejects(
    readRelease(readContext({ blobs, llm }), config, entry),
    (error) => isAppError(error) && error.code === "invalid_response",
  );
});

test("missing notes fail as not_found", async () => {
  const { entry } = await release();
  await assert.rejects(
    readRelease(readContext({ llm: scriptedLlm() }), config, entry),
    (error) => isAppError(error) && error.code === "not_found",
  );
});

test("the prompt hash is pinned", async () => {
  const locale = testLocale("en");
  assert.equal(await promptHash(systemPrompt(locale), responseSchema), GOLDEN_PROMPT_HASH);
  assert.notEqual(
    await promptHash(systemPrompt(testLocale("ja")), responseSchema),
    GOLDEN_PROMPT_HASH,
  );
  assert.ok(!systemPrompt(locale).includes("2.1.333"), "the system text holds no release data");
});

test("the prompt asks for a brief sized by impact and names the limits the reading enforces", () => {
  const system = systemPrompt(testLocale("en"));
  for (const line of BRIEF) assert.ok(system.includes(line));
  assert.ok(system.includes(BRIEF_LENGTHS.point));
  for (const limit of Object.values(PROSE_LIMITS)) {
    assert.ok(system.includes(hardLimit(limit)), `the prompt hides the ${limit}-character limit`);
  }
  assert.deepEqual(Object.keys(responseSchema.shape)[0], "impact");
  assert.ok(
    system.includes(
      "the ones with protected false: one or two at impact 1, three at impact 2, and five at impact 3",
    ),
  );
  assert.ok(system.includes("Protected points come on top of the ceiling"));
  assert.ok(system.includes("keep one more ordinary point"));
  assert.ok(system.includes("at most four ordinary points"));
  const constraints = system.slice(system.indexOf("<final_constraints>"));
  assert.ok(constraints.includes("at most four at impact 2 and six at impact 3"));
  assert.ok(constraints.includes("is never the ordinary point the ceiling removes"));
  assert.ok(system.includes("two protected changes that can fail independently are two points"));
  assert.ok(system.includes("does not qualify"));
  assert.ok(!system.includes("Every item under a Breaking or Removed heading is protected"));
  assert.ok(system.includes("never raise impact to make room"));
  const closing = system.slice(system.indexOf("<final_constraints>"));
  assert.ok(closing.includes("Decide protected apart from the category"));
  assert.ok(closing.includes("never merged, dropped or counted against the ceiling"));
  assert.ok(system.includes("never dropped as setup-specific or as an edge case"));
  assert.ok(system.includes("never put it in a second sentence"));
  assert.ok(system.includes("where the switch lives"));
  assert.ok(system.includes("read the raw list only to catch a protected change"));
});

test("the prompt names the deployment's language, and asks for translation only outside English", () => {
  const en = systemPrompt(testLocale("en"));
  assert.ok(en.includes(outputLanguage("English")));
  assert.ok(!en.includes("rewrite any other English phrase"));
  const zh = systemPrompt(testLocale("zh-CN"));
  assert.ok(zh.includes(outputLanguage(LANGUAGE_NAMES["zh-CN"])));
  assert.ok(systemPrompt(testLocale("ja")).includes(outputLanguage(LANGUAGE_NAMES.ja)));
});

test("the system prompt keeps its sections in order and ends with the hard constraints", () => {
  const system = `\n${systemPrompt(testLocale("en"))}\n`;
  const sections = [
    "role",
    "grounding",
    "selection",
    "grouping_and_classification",
    "fields",
    "examples",
    "style",
    "final_constraints",
  ];
  const positions = sections.map((name) => {
    const open = system.indexOf(`\n<${name}>\n`);
    assert.ok(open >= 0 && system.indexOf(`\n</${name}>\n`) > open, `${name} is a closed section`);
    return open;
  });
  assert.deepEqual(
    positions,
    positions.toSorted((a, b) => a - b),
  );
  assert.ok(system.endsWith("\n</final_constraints>\n"));
  assert.ok(
    system.slice(0, system.indexOf("\n</style>\n")).includes(testLocale("en").writingRules),
    "the locale's writing rules sit inside the style section",
  );
});

test("the prompt keeps categories apart and no longer ranks fix last in a tie-break", () => {
  const system = systemPrompt(testLocale("en"));
  assert.ok(!system.includes("breaking, new, change, fix"));
  assert.ok(system.includes('never folded into a "change" or "new" point'));
  assert.ok(system.includes("Interrupting a running bash command moves it to the background"));
});

test("the prompt states one classification order and scopes facts to the kept points", () => {
  const system = systemPrompt(testLocale("en"));
  const order = [
    "1. Separate first.",
    "2. Breaking first.",
    "3. A specific section heading decides the rest",
    "4. With no specific heading",
  ].map((step) => system.indexOf(step));
  assert.ok(order.every((at) => at >= 0));
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );
  const closing = system.slice(system.indexOf("<final_constraints>"));
  assert.ok(closing.includes("Classify in this order"));
  assert.ok(closing.includes("whatever its heading"));
  assert.ok(system.includes("every breaking point is protected"));
  assert.ok(system.includes('is "fix", never "change", whatever its leading verb'));
  const kept = "the facts the notes state that you keep after condensing";
  assert.ok(system.slice(system.indexOf("<fields>"), system.indexOf("</fields>")).includes(kept));
  assert.ok(closing.toLowerCase().includes("facts the notes state that you keep after condensing"));
  assert.ok(!system.includes("any fact the notes give"));
  assert.ok(!system.includes("every fact from the notes"));
  assert.ok(!system.includes("Every fact stated in the notes"));
});
