import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { promptHash } from "@tracker/engine";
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
import { pollChangelog } from "./poll.ts";
import { PROSE_LIMITS, releasePrompt, responseSchema, systemPrompt } from "./prompt.ts";
import { readRelease } from "./read.ts";

const PAGE = "https://code.claude.com/docs/en/changelog";
const config = parseConfig({
  watch: [page("claude-code", { label: "Claude Code", pageUrl: PAGE, fetchUrl: `${PAGE}.md` })],
});
const notesFixture = readFileSync(new URL("../fixtures/claude-code.md", import.meta.url), "utf8");

// The prompt's version. A change to the system text, the writing rules it includes or the
// response schema must show up here as a deliberate diff.
const GOLDEN_PROMPT_HASH = "5f60ef10bd5b992562734c98057f569086cc008dacb3171b37df5e02c7ebc0c7";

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

const point = (category: string, text: string) => ({ category, text, implication: null });

const reading = {
  summary:
    "Version 2.1.333 adds REVIEW.md support to `/code-review` and lets one workflow agent stop.",
  points: [
    { category: "fix", text: "Fixed a stall in long sessions.", implication: null },
    {
      category: "new",
      text: "Local reviews follow the root REVIEW.md on the default branch.",
      implication: "Teams can steer `/code-review` from one file.",
    },
    { category: "breaking", text: "Removed the legacy `--old` flag.", implication: null },
  ],
  quotes: [
    "Added REVIEW.md support to `/code-review`",
    "Added a notice when a held message from another session expires unanswered",
    "Added support for time travel",
    "See https://example.com for more",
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
      { kind: "quote", text: "Added REVIEW.md support to `/code-review`" },
      {
        kind: "quote",
        text: "Added a notice when a held message from another session expires unanswered",
      },
    ],
    links: { source: PAGE },
  });
  assert.deepEqual(result.judgment, { impact: 2 });
  assert.equal(result.model, "test/deep");
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 5 });
  assert.equal(result.evidenceRef, facts.notesRef);

  const [request] = llm.requests;
  assert.ok(request !== undefined);
  assert.equal(request.role, "deep");
  assert.ok(request.system.endsWith(testLocale("en").writingRules));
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
  assert.deepEqual(
    log.records.map((record) => [record.event, record.fields["dropped"]]),
    [["changelog.quotes_dropped", 2]],
  );
});

test("the six-point cap keeps the model's order, then groups by category", async () => {
  const { entry, blobs } = await release();
  const result = await read(entry, blobs, {
    ...reading,
    points: [
      point("new", "First new point."),
      point("fix", "Important fix that ranks second."),
      point("new", "Third point."),
      point("change", "Fourth point."),
      point("new", "Fifth point."),
      point("new", "Sixth point."),
      point("new", "Seventh point, cut."),
      point("breaking", "Eighth point, cut."),
    ],
  }).outcome;
  assert.ok(result.kind === "document");
  const points = result.document.blocks[0];
  assert.ok(points?.kind === "points");
  assert.deepEqual(
    points.items.map((item) => item.text),
    [
      "First new point.",
      "Third point.",
      "Fifth point.",
      "Sixth point.",
      "Fourth point.",
      "Important fix that ranks second.",
    ],
  );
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
      { category: "new", text: "https://evil.test/only-a-link", implication: null },
      {
        category: "change",
        text: "<b>Hooks</b> run in *parallel* now.\u202e",
        implication: "Faster turns. Source: https://evil.test",
      },
    ],
    quotes: ["[Added](https://evil.test) a notice when a held message"],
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
    "Version 2.1.334 lowers the auto-compact threshold for most 1M models to about 400K tokens. `/model` gains a search box, and `/config` adds an Auto-compact window row. In VS Code the diff view moves and the open file is attached on start.";
  const text =
    "Auto-compact now starts at about 400K tokens on most 1M-context models instead of near the window's end. Long sessions compact earlier and keep more headroom. The old threshold is no longer available.";
  const implication =
    "Long sessions keep their context for less time. Expect a compaction sooner than before.";
  const result = await read(entry, blobs, {
    summary,
    points: [{ category: "change", text, implication }],
    quotes: [],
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
    "Version 2.1.334 lowers the auto-compact threshold for most 1M models to about 400K tokens. `/model` gains a search box, and `/config` adds an Auto-compact window row.",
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
      points: [{ category: "new", text: "Real point.", implication: null }],
      quotes: [],
      impact: 2,
    }).outcome,
    (error) => isAppError(error) && error.code === "invalid_response" && error.kind === "retryable",
  );
});

test("a release with nothing for an engineer is the nothing outcome", async () => {
  const { entry, blobs } = await release();
  for (const answer of [
    { ...reading, impact: 0 },
    { ...reading, points: [], quotes: [], impact: 1 },
  ]) {
    const result = await read(entry, blobs, answer).outcome;
    assert.deepEqual(
      {
        kind: result.kind,
        reason: result.kind === "nothing" ? result.reason : null,
        model: result.model,
      },
      { kind: "nothing", reason: "no_engineer_facing_change", model: "test/deep" },
    );
  }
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
