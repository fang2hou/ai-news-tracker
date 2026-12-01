import assert from "node:assert/strict";
import { test } from "node:test";

import { promptHash } from "@tracker/engine";
import type { Entry, LocaleId, SourceState } from "@tracker/engine";
import { manualClock, memoryBlobs, memorySourceState } from "@tracker/engine/memory";
import {
  entryRow,
  fakeFetch,
  readContext,
  recordingLogger,
  scriptedLlm,
  testLocale,
} from "@tracker/engine/testing";
import type { CannedResponse, FakeFetch } from "@tracker/engine/testing";
import { AppError, isAppError, sha256Hex } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { itemUrl } from "./api.ts";
import type { Comment } from "./api.ts";
import { parseConfig } from "./config.ts";
import type { HnOptions } from "./config.ts";
import type { Facts } from "./facts.ts";
import { STANCE_LABELS } from "./labels.ts";
import { deepSchema, deepSystem, relevanceSchema, relevanceSystem } from "./prompt.ts";
import type { DeepAnswer } from "./prompt.ts";
import { NOTHING, readHnStory, selectComments } from "./read.ts";
import { READING, readingKey, readingRowSchema } from "./state.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const ID = 4242;
const PAGE = "https://example.com/story/4242";
const THREAD = "https://news.ycombinator.com/item?id=4242";

// The prompts' versions. A change to their text, the writing rules or the profile they include,
// or their response schema must show up here as a deliberate diff.
const GOLDEN_DEEP_HASH = "096859dacb87889da574c4aaa73402473c0655cc848bed0a2d22af3f7305bfc1";
const GOLDEN_RELEVANCE_HASH = "8cc2eb77a576c53dbf9e16c78b1e48948ab3ec62925c34a4fa6a052d7f612936";

function facts(over: Partial<Facts> = {}): Facts {
  return {
    storyId: ID,
    heat: 85,
    level: "H2",
    relevance: "core",
    gates: ["G1"],
    productRelease: false,
    points: 140,
    comments: 40,
    qualifiedAt: NOW - HOUR,
    ...over,
  };
}

function entry(over: Partial<Entry> = {}): Entry {
  return entryRow({
    source: "hn",
    key: String(ID),
    url: PAGE,
    title: "A coding agent adds a review mode",
    publishedAt: NOW - 2 * HOUR,
    facts: facts(),
    status: "reading",
    ...over,
  });
}

function comment(id: number, parent: number, text: string, kids: number[] = []): CannedResponse {
  return { json: { by: "someone", id, kids, parent, text, time: 1_796_085_000, type: "comment" } };
}

function story(over: Record<string, Json> = {}): CannedResponse {
  return {
    json: {
      by: "someone",
      descendants: 4,
      id: ID,
      kids: [5001, 5002, 5003],
      score: 140,
      time: Math.floor((NOW - 2 * HOUR) / 1000),
      title: "A coding agent adds a review mode",
      type: "story",
      url: PAGE,
      ...over,
    },
  };
}

const ARTICLE = `<html><head><title>Review mode</title><script>track()</script></head><body>
<nav>Home</nav><article><h1>Review mode</h1><p>Version 2.4 runs the test suite before it proposes a diff.</p></article>
</body></html>`;

function upstream(
  page: CannedResponse | AppError = {
    body: ARTICLE,
    headers: { "content-type": "text/html; charset=utf-8" },
  },
): FakeFetch {
  return fakeFetch({
    [itemUrl(ID)]: story(),
    [PAGE]: page,
    [itemUrl(5001)]: comment(5001, ID, "It caught a regression for me on the first day.", [5004]),
    [itemUrl(5002)]: comment(
      5002,
      ID,
      "Running the whole suite on every diff is slow on a big repository.",
    ),
    [itemUrl(5003)]: { json: { deleted: true, id: 5003, parent: ID, time: 1, type: "comment" } },
    [itemUrl(5004)]: comment(5004, 5001, "Same here, it found a flaky test &amp; a real bug."),
  });
}

const RUBRIC = { fit: 3, impact: 2, substance: 2, evidence: 3 };

function answer(over: Partial<DeepAnswer> = {}): DeepAnswer {
  return {
    headline: null,
    summary: "Version 2.4 runs the tests before proposing a diff.",
    points: [
      { text: "Review mode runs the test suite before a diff is proposed.", implication: null },
      { text: "It is on by default.", implication: "Existing habits change without a setting." },
    ],
    discussion: {
      summary: "Most welcome it; some worry about speed on large repositories.",
      stances: [
        {
          side: "for",
          text: "It catches regressions early.",
          quote: "It caught a regression for me on the first day.",
        },
        { side: "against", text: "It is slow on big repositories.", quote: null },
        {
          side: "context",
          text: "One user found a flaky test with it.",
          quote: "words nobody wrote in the thread",
        },
      ],
    },
    rubric: RUBRIC,
    ...over,
  };
}

interface Setup {
  readonly fetch?: FakeFetch;
  readonly answer?: unknown;
  readonly locale?: LocaleId;
  readonly options?: HnOptions;
  readonly state?: SourceState;
  readonly entry?: Entry;
  readonly fail?: AppError;
}

async function read(setup: Setup = {}) {
  const clock = manualClock(NOW);
  const llm = scriptedLlm();
  if (setup.fail !== undefined) llm.fail("deep", setup.fail);
  else
    llm.answer("deep", setup.answer ?? answer(), {
      model: "test/deep",
      usage: { inputTokens: 100, outputTokens: 50 },
    });
  const blobs = memoryBlobs();
  const state = setup.state ?? memorySourceState(clock)("hn");
  const fetch = setup.fetch ?? upstream();
  const log = recordingLogger();
  const config = parseConfig(setup.options ?? {});
  const ctx = readContext({
    source: "hn",
    clock,
    llm,
    blobs,
    state,
    fetch,
    log,
    locale: testLocale(setup.locale ?? "en"),
  });
  const outcome = await readHnStory(ctx, config, setup.entry ?? entry());
  return { outcome, llm, blobs, state, fetch, log, config };
}

const userPrompt = (llm: ReturnType<typeof scriptedLlm>) =>
  JSON.parse(llm.requests[0]?.prompt ?? "null") as {
    title: string;
    url: string | null;
    piece: { title: string | null; text: string } | null;
    comments: { depth: number; text: string }[];
    prior: { summary: string; points: string[]; discussion: string | null } | null;
  };

test("a reading becomes a document with a points block and a discussion block, linked to the story and its thread", async () => {
  const { outcome, llm, blobs } = await read();
  assert.equal(outcome.kind, "document");
  if (outcome.kind !== "document") return;
  assert.deepEqual(outcome.document, {
    headline: "A coding agent adds a review mode",
    summary: "Version 2.4 runs the tests before proposing a diff.",
    blocks: [
      {
        kind: "points",
        items: [
          { text: "Review mode runs the test suite before a diff is proposed." },
          { text: "It is on by default.", note: "Existing habits change without a setting." },
        ],
      },
      {
        kind: "discussion",
        summary: "Most welcome it; some worry about speed on large repositories.",
        stances: [
          {
            label: "For",
            text: "It catches regressions early.",
            quote: "It caught a regression for me on the first day.",
          },
          { label: "Against", text: "It is slow on big repositories." },
          // The quote is not in the thread, and it is kept: this source does not check quotes.
          {
            label: "Context",
            text: "One user found a flaky test with it.",
            quote: "words nobody wrote in the thread",
          },
        ],
      },
    ],
    links: { source: PAGE, discussion: THREAD },
  });
  assert.deepEqual(outcome.judgment, RUBRIC);
  assert.equal(outcome.model, "test/deep");
  assert.deepEqual(outcome.usage, { inputTokens: 100, outputTokens: 50 });
  const request = llm.requests[0];
  assert.equal(request?.role, "deep");
  assert.equal(outcome.inputHash, await sha256Hex(request?.prompt ?? ""));
  assert.equal(outcome.promptHash, await promptHash(request?.system ?? "", deepSchema));
  assert.ok(outcome.evidenceRef !== null);
  const pinned = await blobs.get(outcome.evidenceRef);
  assert.equal(new TextDecoder().decode(pinned ?? new Uint8Array()), request?.prompt);
  const prompt = userPrompt(llm);
  assert.deepEqual(prompt.piece, {
    title: "Review mode",
    text: "Review mode\n\nVersion 2.4 runs the test suite before it proposes a diff.",
  });
  assert.deepEqual(prompt.comments, [
    { depth: 0, text: "It caught a regression for me on the first day." },
    { depth: 1, text: "Same here, it found a flaky test & a real bug." },
    { depth: 0, text: "Running the whole suite on every diff is slow on a big repository." },
  ]);
  assert.equal(prompt.prior, null);
});

test("the stance labels come from this source's table in the deployment's locale", async () => {
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const { outcome } = await read({ locale });
    assert.ok(outcome.kind === "document");
    const discussion = outcome.document.blocks[1];
    assert.ok(discussion?.kind === "discussion");
    assert.deepEqual(
      discussion.stances.map((stance) => stance.label),
      [STANCE_LABELS[locale].for, STANCE_LABELS[locale].against, STANCE_LABELS[locale].context],
    );
  }
});

test("a translated headline replaces the title, and no discussion means no discussion block", async () => {
  const { outcome } = await read({
    answer: answer({ headline: "コーディングエージェントにレビューモード", discussion: null }),
    locale: "ja",
  });
  assert.ok(outcome.kind === "document");
  assert.equal(outcome.document.headline, "コーディングエージェントにレビューモード");
  assert.deepEqual(
    outcome.document.blocks.map((block) => block.kind),
    ["points"],
  );
});

test("a linked page that cannot be read is not a failure: the reading goes on from the discussion", async () => {
  const pages: (CannedResponse | AppError)[] = [
    new AppError("address_blocked", "private address"),
    new AppError("timeout", "slow"),
    new AppError("response_too_large", "too big"),
    { status: 404, body: "missing" },
    { body: "%PDF-1.7", headers: { "content-type": "application/pdf" } },
    { body: "<html><body></body></html>", headers: { "content-type": "text/html" } },
  ];
  for (const page of pages) {
    const { outcome, llm, log } = await read({ fetch: upstream(page) });
    assert.equal(outcome.kind, "document");
    const prompt = userPrompt(llm);
    assert.equal(prompt.piece, null);
    assert.equal(prompt.comments.length, 3);
    assert.ok(log.records.some((record) => record.event.startsWith("hn.page_")));
  }
});

test("a text post is read from its own body, and links to its thread", async () => {
  const fetch = fakeFetch({
    [itemUrl(ID)]: story({
      url: "",
      text: "Ask HN: how do you review <i>agent</i> diffs?",
      kids: [],
    }),
  });
  const { outcome, llm } = await read({
    fetch,
    entry: entry({ url: THREAD, title: "Ask HN: how do you review agent diffs?" }),
  });
  assert.ok(outcome.kind === "document");
  assert.deepEqual(userPrompt(llm).piece, {
    title: null,
    text: "Ask HN: how do you review agent diffs?",
  });
  assert.deepEqual(outcome.document.links, { source: THREAD, discussion: THREAD });
});

test("hostile model text is cleaned of links, markup, mentions and citations everywhere in the document", async () => {
  const { outcome } = await read({
    answer: answer({
      headline: "**Review mode** ships [now](https://evil.example/x)",
      summary: "Version 2.4 runs tests first. Source: https://evil.example/a [1]",
      points: [
        {
          text: "@everyone run `npm test` before <b>every</b> diff https://evil.example/b",
          implication: "See <a href='https://evil.example'>this</a>",
        },
        { text: "https://evil.example/only", implication: null },
      ],
      discussion: {
        summary: "# Mostly positive <@123>",
        stances: [
          {
            side: "for",
            text: "Good [link](https://evil.example/c)",
            quote: "visit www.evil.example now",
          },
          {
            side: "against",
            text: "![chart](https://evil.example/i.png) Slow on big repositories",
            quote: null,
          },
        ],
      },
    }),
  });
  assert.ok(outcome.kind === "document");
  const { document } = outcome;
  assert.equal(document.headline, "Review mode ships now");
  assert.equal(document.summary, "Version 2.4 runs tests first.");
  assert.deepEqual(document.blocks[0], {
    kind: "points",
    items: [{ text: "everyone run `npm test` before every diff", note: "See this" }],
  });
  assert.deepEqual(document.blocks[1], {
    kind: "discussion",
    summary: "Mostly positive",
    stances: [
      { label: "For", text: "Good link", quote: "visit now" },
      { label: "Against", text: "chart Slow on big repositories" },
    ],
  });
  const prose = [
    document.headline,
    document.summary,
    ...document.blocks.flatMap((block) =>
      block.kind === "points"
        ? block.items.flatMap((item) => [item.text, item.note ?? ""])
        : block.kind === "discussion"
          ? [block.summary, ...block.stances.flatMap((stance) => [stance.text, stance.quote ?? ""])]
          : [block.text],
    ),
  ];
  for (const text of prose) assert.ok(!/https?:|www\.|evil\.example|<|\*\*|\[/u.test(text), text);
});

test("a rubric that finds nothing worth publishing is the nothing outcome, after the model call", async () => {
  const vent = { fit: 2, impact: 1, substance: 1, evidence: 0 };
  const { outcome, llm } = await read({ answer: answer({ rubric: vent }) });
  assert.equal(outcome.kind, "nothing");
  assert.ok(outcome.kind === "nothing");
  assert.equal(outcome.reason, NOTHING.notPublishable);
  assert.equal(outcome.model, "test/deep");
  assert.equal(llm.requests.length, 1);
  const exploit = await read({
    answer: answer({ rubric: { fit: 1, impact: 0, substance: 3, evidence: 3 } }),
  });
  assert.equal(exploit.outcome.kind, "nothing");
});

test("a story that is gone, or has nothing to read, is the nothing outcome without a model call", async () => {
  const gone = await read({ fetch: fakeFetch({ [itemUrl(ID)]: { json: null } }) });
  assert.ok(gone.outcome.kind === "nothing");
  assert.equal(gone.outcome.reason, NOTHING.unavailable);
  assert.equal(gone.outcome.model, "none");
  assert.equal(gone.llm.requests.length, 0);
  const empty = await read({
    fetch: fakeFetch({
      [itemUrl(ID)]: story({ kids: [] }),
      [PAGE]: new AppError("address_blocked", "private"),
    }),
  });
  assert.ok(empty.outcome.kind === "nothing");
  assert.equal(empty.outcome.reason, NOTHING.noEvidence);
  assert.equal(empty.llm.requests.length, 0);
});

test("a model slip that leaves no summary or point fails as retryable; model errors pass through", async () => {
  await assert.rejects(
    read({ answer: answer({ summary: "https://evil.example/only" }) }),
    (error) => isAppError(error) && error.code === "invalid_response" && error.kind === "retryable",
  );
  await assert.rejects(
    read({ answer: answer({ points: [{ text: "[1]", implication: null }] }) }),
    (error) => isAppError(error) && error.code === "invalid_response",
  );
  await assert.rejects(
    read({ fail: new AppError("ai_paused", "paused") }),
    (error) => isAppError(error) && error.code === "ai_paused",
  );
  await assert.rejects(
    read({ fetch: fakeFetch({ [itemUrl(ID)]: new AppError("upstream_unavailable", "down") }) }),
    (error) => isAppError(error) && error.code === "upstream_unavailable",
  );
});

test("a reading records what it saw, and a refresh reads the prior reading and puts the comments it saw last", async () => {
  const clock = manualClock(NOW);
  const state = memorySourceState(clock)("hn");
  const first = await read({ state });
  assert.equal(first.outcome.kind, "document");
  const stored = await state.get(READING, readingKey(ID, 1));
  assert.ok(stored !== null);
  const row = readingRowSchema.parse(stored.value);
  assert.equal(row.comments, 4);
  assert.deepEqual(row.commentIds, [5001, 5004, 5002]);
  assert.equal(row.summary, "Version 2.4 runs the tests before proposing a diff.");
  assert.equal(row.points.length, 2);

  const fetch = upstream();
  fetch.on(itemUrl(ID), story({ kids: [5001, 5002, 5003, 5005], descendants: 30 }));
  fetch.on(itemUrl(5005), comment(5005, ID, "A new comment after the first reading."));
  const refresh = await read({
    state,
    fetch,
    entry: entry({ revision: 2, readRevision: 1 }),
    options: { read: { maxComments: 2 } },
  });
  assert.equal(refresh.outcome.kind, "document");
  const prompt = userPrompt(refresh.llm);
  assert.deepEqual(prompt.prior, {
    summary: row.summary,
    points: row.points,
    discussion: row.discussion,
  });
  assert.deepEqual(
    prompt.comments.map((one) => one.text),
    ["A new comment after the first reading.", "It caught a regression for me on the first day."],
  );
  const second = await state.get(READING, readingKey(ID, 2));
  assert.equal(readingRowSchema.parse(second?.value).comments, 30);
  // A retry of the same revision still reads the reading before it.
  const retry = await read({ state, fetch, entry: entry({ revision: 2, readRevision: 1 }) });
  assert.deepEqual(userPrompt(retry.llm).prior?.summary, row.summary);
});

test("the comment selection puts unseen comments first and stays within its count and budget", () => {
  const comments: Comment[] = [1, 2, 3, 4].map((id) => ({
    id,
    parentId: 0,
    depth: 0,
    text: `comment ${id} `.repeat(20).trim(),
  }));
  assert.deepEqual(
    selectComments(comments, [1, 2], 3, 10_000).map((one) => one.id),
    [3, 4, 1],
  );
  const budget = selectComments(comments, [], 16, 250);
  assert.deepEqual(
    budget.map((one) => one.id),
    [1, 2],
  );
  assert.ok(budget.reduce((sum, one) => sum + one.text.length, 0) <= 250);
  const long = selectComments(
    [{ id: 9, parentId: 0, depth: 0, text: "y".repeat(5000) }],
    [],
    16,
    10_000,
  );
  assert.equal(long[0]?.text.length, 1500);
});

test("golden: the reading prompt's and the title screen's hashes", async () => {
  const config = parseConfig({});
  assert.equal(
    await promptHash(deepSystem(config.profile, testLocale("en")), deepSchema),
    GOLDEN_DEEP_HASH,
  );
  assert.equal(
    await promptHash(relevanceSystem(config.profile), relevanceSchema),
    GOLDEN_RELEVANCE_HASH,
  );
  // The title screen depends on neither the locale nor anything a deployment writes but the profile.
  assert.ok(!relevanceSystem(config.profile).includes("Write in the"));
  assert.ok(deepSystem(config.profile, testLocale("ja")).includes("Japanese"));
});
