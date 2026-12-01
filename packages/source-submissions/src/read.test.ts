import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { RUBRIC_INSTRUCTIONS } from "@tracker/editorial";
import { promptHash } from "@tracker/engine";
import type { Entry } from "@tracker/engine";
import { memoryBlobs } from "@tracker/engine/memory";
import {
  entryRow,
  fakeFetch,
  readContext,
  recordingLogger,
  scriptedLlm,
  testLocale,
} from "@tracker/engine/testing";
import { AppError, sha256Hex } from "@tracker/kernel";

import { parseConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import { NOTHING_TO_READ, readSubmission } from "./read.ts";
import { deepSchema, deepSystem } from "./prompt.ts";

const GOLDEN_DEEP_HASH = "2209d7e8b0d136864894fe963d0db0bef6b3c9b48ba1b354f90289a50daef1ab";

const config = parseConfig({ access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" } });
const PAGE_URL = "https://blog.example.com/posts/agent-review";
const POST_URL = "https://x.com/i/status/1900000000000000003";
const FX_URL = "https://api.fxtwitter.com/2/conversation/1900000000000000003?ranking_mode=likes";
const fixture = (name: string): string =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

function submission(url: string, facts: Partial<Facts> = {}): Entry<Facts> {
  return {
    ...entryRow({ source: "submissions", key: url, url, title: url }),
    facts: { note: null, submitter: null, ...facts },
  };
}

const answer = (over: Record<string, unknown> = {}) => ({
  headline: "コーディングエージェントに自分の PR をレビューさせた 6 週間",
  summary:
    "6 週間、エージェントを最初のレビュアーにした記録。初回レビューまでの時間が大きく縮んだ。",
  points: [
    {
      text: "初回レビューまでの中央値が 5.2 時間から 14 分に短縮した。",
      implication: null,
    },
    {
      text: "公開 API の変更を見逃した 2 件を受け、型の変更で承認を止めるようにした。",
      implication: "契約テストのない変更はエージェントにも見えない。",
    },
  ],
  rubric: {
    fit: { score: 3, why: "AI でのコードレビューの実例です" },
    impact: { score: 2, why: "レビュー体制の参考になります" },
    substance: { score: 3, why: "測定した数字があります" },
    evidence: { score: 2, why: "社内の計測にもとづいています" },
  },
  ...over,
});

function setup(responses: Record<string, Parameters<ReturnType<typeof fakeFetch>["on"]>[1]>) {
  const fetch = fakeFetch();
  for (const [url, response] of Object.entries(responses)) fetch.on(url, response);
  const llm = scriptedLlm();
  const log = recordingLogger();
  const blobs = memoryBlobs();
  const ctx = readContext({ fetch, llm, log, blobs, locale: testLocale("ja") });
  return { ctx, fetch, llm, log, blobs };
}

const html = {
  headers: { "content-type": "text/html; charset=utf-8" },
  body: fixture("page.html.txt"),
};

test("a page and its note are read in one deep call that writes the document and a reason for each score", async () => {
  const { ctx, fetch, llm, blobs } = setup({ [PAGE_URL]: html });
  llm.answer("deep", answer(), {
    model: "deep-model",
    usage: { inputTokens: 900, outputTokens: 300 },
  });
  const entry = submission(PAGE_URL, {
    note: "測定の数字が出ています",
    submitter: { id: "sato@example.com", name: "佐藤" },
  });
  const outcome = await readSubmission(ctx, config, entry);
  assert.equal(outcome.kind, "document");
  if (outcome.kind !== "document") return;

  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0]?.init?.maxBytes, 1024 * 1024);
  assert.equal(fetch.calls[0]?.init?.timeoutMs, 10_000);
  const [request] = llm.requests;
  assert.equal(request?.role, "deep");
  const evidence = JSON.parse(request?.prompt ?? "{}") as Record<string, string | null>;
  assert.equal(evidence["url"], PAGE_URL);
  assert.equal(
    evidence["title"],
    "How we let a coding agent review its own pull requests & what broke",
  );
  assert.match(
    evidence["text"] ?? "",
    /^How we let a coding agent review[^]*Median time to first review fell/u,
  );
  assert.doesNotMatch(evidence["text"] ?? "", /Archive|Copyright|analytics|font-family/u);
  assert.equal(evidence["note"], "測定の数字が出ています");

  assert.deepEqual(outcome.document, {
    headline: "コーディングエージェントに自分の PR をレビューさせた 6 週間",
    summary:
      "6 週間、エージェントを最初のレビュアーにした記録。初回レビューまでの時間が大きく縮んだ。",
    blocks: [
      {
        kind: "points",
        items: [
          { text: "初回レビューまでの中央値が 5.2 時間から 14 分に短縮した。" },
          {
            text: "公開 API の変更を見逃した 2 件を受け、型の変更で承認を止めるようにした。",
            note: "契約テストのない変更はエージェントにも見えない。",
          },
        ],
      },
    ],
    links: { source: PAGE_URL },
    attribution: "佐藤",
  });
  assert.deepEqual(outcome.judgment, answer().rubric);
  assert.equal(outcome.model, "deep-model");
  assert.deepEqual(outcome.usage, { inputTokens: 900, outputTokens: 300 });
  assert.equal(outcome.inputHash, await sha256Hex(request?.prompt ?? ""));
  assert.equal(outcome.promptHash, await promptHash(request?.system ?? "", deepSchema));
  assert.equal(
    new TextDecoder().decode((await blobs.get(outcome.evidenceRef ?? "")) ?? new Uint8Array()),
    request?.prompt,
  );
});

test("a rubric below the bar still writes the document, so a later override has one to publish", async () => {
  const { ctx, llm } = setup({ [PAGE_URL]: html });
  llm.answer(
    "deep",
    answer({
      rubric: {
        fit: { score: 1, why: "AI 開発の話題ではありません" },
        impact: { score: 0, why: "仕事の進め方は変わりません" },
        substance: { score: 1, why: "個人の感想が中心です" },
        evidence: { score: 2, why: "実体験にもとづいています" },
      },
    }),
  );
  const outcome = await readSubmission(ctx, config, submission(PAGE_URL));
  assert.equal(outcome.kind, "document");
  assert.equal(outcome.kind === "document" ? outcome.judgment.impact.score : -1, 0);
});

test("a page that cannot be read falls back to the note; with no note the reading is nothing, without a model call", async () => {
  const cases = [
    { status: 404, body: "gone" },
    { headers: { "content-type": "application/pdf" }, body: "%PDF" },
    { headers: { "content-type": "text/html" }, body: "<html><body><nav>menu</nav></body></html>" },
    new AppError("address_blocked", "private address"),
    new AppError("timeout", "slow"),
  ];
  for (const response of cases) {
    const withNote = setup({ [PAGE_URL]: response });
    withNote.llm.answer("deep", answer({ headline: null }));
    const outcome = await readSubmission(
      withNote.ctx,
      config,
      submission(PAGE_URL, { note: "本文の抜粋：エージェントにレビューさせた。" }),
    );
    assert.equal(outcome.kind, "document");
    const evidence = JSON.parse(withNote.llm.requests[0]?.prompt ?? "{}") as Record<
      string,
      unknown
    >;
    assert.equal(evidence["text"], null);
    assert.equal(evidence["title"], null);
    assert.equal(evidence["note"], "本文の抜粋：エージェントにレビューさせた。");
    // No title anywhere: the headline is the page's address.
    assert.equal(
      outcome.kind === "document" ? outcome.document.headline : "",
      "blog.example.com/posts/agent-review",
    );

    const bare = setup({ [PAGE_URL]: response });
    const nothing = await readSubmission(bare.ctx, config, submission(PAGE_URL));
    assert.deepEqual(
      {
        kind: nothing.kind,
        reason: nothing.kind === "nothing" ? nothing.reason : "",
        model: nothing.model,
      },
      { kind: "nothing", reason: NOTHING_TO_READ, model: "none" },
    );
    assert.equal(bare.llm.requests.length, 0);
  }
});

test("an X post is read through FxTwitter: the quoted post, the author's thread and the top replies", async () => {
  const { ctx, fetch, llm } = setup({
    [FX_URL]: {
      headers: { "content-type": "application/json" },
      body: fixture("x-conversation.json"),
    },
  });
  llm.answer("deep", answer({ headline: null }));
  const outcome = await readSubmission(ctx, config, submission(POST_URL));
  assert.deepEqual(
    fetch.calls.map((call) => [call.url, call.init?.redirect]),
    [[FX_URL, "error"]],
  );
  const evidence = JSON.parse(llm.requests[0]?.prompt ?? "{}") as Record<string, string>;
  assert.equal(
    evidence["title"],
    "@toolsmith: We are releasing an open agent harness for code review, with the evaluation we ran on 1,200 real pull requests.",
  );
  assert.equal(
    evidence["text"],
    [
      "Original post by @lab",
      "We are releasing an open agent harness for code review, with the evaluation we ran on 1,200 real pull requests.",
      "Quoted by @toolsmith",
      "2/ The agent now runs the test suite before it opens a pull request, and reviewers stopped reverting its changes. https://x.com/lab/status/1900000000000000001",
      "Thread by @toolsmith (3 posts)",
      "1/ 1/ We moved our review bot to the open harness last month. Notes below.",
      "2/ 3/ Review cost went down by a third; latency went from hours to minutes.",
      "Top replies",
    ].join("\n\n") +
      "\n\n- @maintainer (55 likes): Same result here with a smaller repo.\n- @reviewer (40 likes): Did escaped defects change, or only latency?",
  );
  assert.equal(outcome.kind === "document" ? outcome.document.headline : "", evidence["title"]);
});

test("an X post that is gone, or an API that fails, is unreadable and falls back like a page", async () => {
  for (const response of [
    { status: 404, body: "" },
    { status: 500, body: "" },
    { json: { status: null } },
  ]) {
    const { ctx, llm, fetch } = setup({ [FX_URL]: response });
    const outcome = await readSubmission(ctx, config, submission(POST_URL));
    assert.equal(outcome.kind, "nothing");
    assert.equal(llm.requests.length, 0);
    assert.deepEqual(
      fetch.calls.map((call) => call.url),
      [FX_URL],
    );
  }
});

test("model text is cleaned; a summary, every point or a reason that cleans to nothing is a slip read again", async () => {
  const cleaned = setup({ [PAGE_URL]: html });
  cleaned.llm.answer(
    "deep",
    answer({
      summary: "要点は [こちら](https://evil.example/x) を参照。[1]",
      rubric: { ...answer().rubric, fit: { score: 3, why: "一次情報です https://evil.example" } },
    }),
  );
  const outcome = await readSubmission(cleaned.ctx, config, submission(PAGE_URL));
  assert.equal(outcome.kind, "document");
  if (outcome.kind === "document") {
    assert.doesNotMatch(JSON.stringify(outcome.document), /evil\.example|\[1\]/u);
    assert.doesNotMatch(outcome.judgment.fit.why, /evil/u);
  }
  for (const broken of [
    { summary: "https://evil.example" },
    { points: [{ text: "https://evil.example", implication: null }] },
    { rubric: { ...answer().rubric, impact: { score: 2, why: "https://evil.example" } } },
  ]) {
    const { ctx, llm } = setup({ [PAGE_URL]: html });
    llm.answer("deep", answer(broken));
    await assert.rejects(readSubmission(ctx, config, submission(PAGE_URL)), {
      code: "invalid_response",
    });
  }
});

test("model errors pass through for the engine to retry", async () => {
  const { ctx, llm } = setup({ [PAGE_URL]: html });
  llm.fail("deep", new AppError("ai_paused", "paused"));
  await assert.rejects(readSubmission(ctx, config, submission(PAGE_URL)), { code: "ai_paused" });
});

test("golden: the reading prompt's hash", async () => {
  const system = deepSystem(config.profile, testLocale("en"));
  for (const line of RUBRIC_INSTRUCTIONS) assert.ok(system.includes(line));
  assert.equal(await promptHash(system, deepSchema), GOLDEN_DEEP_HASH);
});
