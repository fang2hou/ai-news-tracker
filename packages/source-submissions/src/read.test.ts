import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BRIEF,
  RUBRIC_INSTRUCTIONS,
  hardLimit,
  insightInstructions,
  LANGUAGE_NAMES,
  outputLanguage,
} from "@tracker/editorial";
import { promptHash } from "@tracker/engine";
import type { Entry } from "@tracker/engine";
import { guardedFetch } from "@tracker/engine/egress";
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
import { NOTHING_TO_READ, originalSubmission, readSubmission } from "./read.ts";
import { POINTS_BUDGET, PROSE_LIMITS, deepSchema, deepSystem } from "./prompt.ts";

const GOLDEN_DEEP_HASH = "abfa64a97550d1dd951a3445cd010c09fb7b5ff6e642ff3e88df1c003051aa3f";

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
    submitter: { id: "id-sato-0001", name: "佐藤" },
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
  const kept = (await blobs.get(outcome.evidenceRef ?? "")) ?? new Uint8Array();
  assert.equal(new TextDecoder().decode(kept), request?.prompt);
  const sent = JSON.parse(request?.prompt ?? "{}") as Record<string, string | null>;
  assert.deepEqual(originalSubmission(kept), {
    title: sent["title"],
    text: sent["text"],
    discussion: sent["note"] === null ? [] : [sent["note"]],
  });
});

test("a submission's original is marked truncated when the reading kept only the start of its page", () => {
  const evidence = { title: "A long page", text: "The first part.", note: null, truncated: true };
  assert.deepEqual(originalSubmission(new TextEncoder().encode(JSON.stringify(evidence))), {
    title: "A long page",
    text: "The first part.",
    discussion: [],
    truncated: true,
  });
});

test("a GitHub PDF submission uses converted text and keeps the viewer link", async () => {
  const viewer = "https://github.com/owner/repo/blob/main/report.pdf";
  const raw = "https://raw.githubusercontent.com/owner/repo/main/report.pdf";
  const { ctx, llm, log } = setup({});
  const fetch = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async (input) => {
      if (input === viewer) return new Response(html.body, { headers: html.headers });
      assert.equal(input, raw);
      return new Response("%PDF-1.7\n%%EOF\n", { headers: { "content-type": "application/pdf" } });
    },
  });
  llm.answer("deep", answer());
  const text = "Results from the report.";
  const outcome = await readSubmission(
    { ...ctx, fetch, pdfText: async () => text },
    config,
    submission(viewer),
  );
  assert.equal(outcome.kind === "document" && outcome.document.links.source, viewer);
  const evidence = JSON.parse(llm.requests[0]?.prompt ?? "{}") as Record<string, unknown>;
  assert.equal(evidence["url"], viewer);
  assert.equal(evidence["text"], text);
  assert.equal(
    log.records.find(({ event }) => event === "linked_page.read")?.fields["reason"],
    "github_pdf",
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
    {
      headers: { "content-type": "text/html" },
      body: `<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={};</script><p>Verifying you are human.</p></body></html>`,
    },
    { status: 403, headers: { "content-type": "text/html", "cf-mitigated": "challenge" } },
    { status: 401, ...html },
    { status: 403, ...html },
    { status: 429, ...html },
    { status: 503, ...html },
    {
      headers: { "content-type": "text/html" },
      body: `<html><head><script type="module" src="/main.js"></script></head><body><div id="app"></div></body></html>`,
    },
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
    assert.doesNotMatch(withNote.llm.requests[0]?.prompt ?? "", /Verifying|Median time/u);
    const record = withNote.log.records.find((one) => one.event === "linked_page.read");
    assert.deepEqual([record?.fields["pieceUsed"], record?.fields["fallback"]], [false, "note"]);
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
    const bareRecord = bare.log.records.find((one) => one.event === "linked_page.read");
    assert.equal(bareRecord?.fields["fallback"], "nothing");
  }
});

test("a short genuine page is kept, and its attempt is logged with a digest instead of the URL", async () => {
  const url = `${PAGE_URL}?ref=hn&session=s3cr3t`;
  const body =
    "<html><head><title>2.4.1</title></head><body><article><p>2.4.1 fixes a crash on start-up.</p></article></body></html>";
  const { ctx, llm, log } = setup({ [url]: { headers: { "content-type": "text/html" }, body } });
  llm.answer("deep", answer());
  await readSubmission(ctx, config, submission(url));
  const evidence = JSON.parse(llm.requests[0]?.prompt ?? "{}") as Record<string, unknown>;
  assert.equal(evidence["text"], "2.4.1 fixes a crash on start-up.");
  assert.equal(Object.hasOwn(evidence, "truncated"), false);
  const records = log.records.filter((one) => one.event === "linked_page.read");
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]?.fields, {
    revision: 1,
    urlSha256: await sha256Hex(url),
    stage: "page",
    reason: "document",
    statusClass: "2xx",
    status: 200,
    mediaFamily: "html",
    bytes: new TextEncoder().encode(body).byteLength,
    chars: "2.4.1 fixes a crash on start-up.".length,
    truncated: false,
    elapsedMs: 0,
    pieceUsed: true,
    fallback: "none",
  });
  assert.doesNotMatch(JSON.stringify(log.records), /s3cr3t|session=|blog\.example\.com/u);
});

test("an oversized submitted page reaches the judge as an excerpt of the original", async () => {
  const { ctx, llm, log } = setup({});
  const text = "Version 2.4 fixes a crash when loading the editor.";
  const prefix = `<article><p>${text}</p>`;
  const fetch = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async () =>
      new Response(`${prefix}<p>Outside the prefix.</p>`, { headers: html.headers }),
  });
  llm.answer("deep", answer());
  const result = await readSubmission(
    { ...ctx, fetch },
    { ...config, read: { ...config.read, pageBytes: prefix.length } },
    submission(PAGE_URL),
  );
  assert.equal(result.kind, "document");
  assert.deepEqual(JSON.parse(llm.requests[0]?.prompt ?? "{}"), {
    url: PAGE_URL,
    title: null,
    text,
    note: null,
    truncated: true,
  });
  assert.match(llm.requests[0]?.system ?? "", /excerpt from the start of the linked page/u);
  assert.equal(
    log.records.find((record) => record.event === "linked_page.read")?.fields["truncated"],
    true,
  );
});

test("an X post is read through its own reader, not as a linked page", async () => {
  const { ctx, llm, log } = setup({
    [FX_URL]: { json: JSON.parse(fixture("x-conversation.json")) },
  });
  llm.answer("deep", answer());
  await readSubmission(ctx, config, submission(POST_URL));
  assert.equal(log.records.filter((one) => one.event === "linked_page.read").length, 0);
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

test("prose past its length keeps whole sentences, and a fragment cut short ends at a clause", async () => {
  const summary =
    "6 週間、コーディングエージェントを PR の最初のレビュアーにした記録。初回レビューまでの中央値は 5.2 時間から 14 分に縮み、人間のレビュアーは設計と命名に時間を回せるようになった。一方で公開 API の変更を 2 件見逃し、型の変更があると承認を止める設定を後から加えた。チームは今もこの運用を続けており、レビュー待ちで止まる PR はほとんどなくなったという。導入前の 1 か月と比べると、差し戻しの回数もおよそ 3 割減った。";
  const point =
    "公開 API の変更を見逃した 2 件を受けて、型の変更を含む PR では承認を止めるようにし、契約テストのない変更はエージェントにも人間にも見えないという前提でレビュー手順を組み直し、差分の要約には変更された公開シンボルの一覧を必ず含めるようにして、レビュアーがその一覧から先に読む運用に変え、さらに週に一度は見逃しの記録を全員で振り返る時間を設け、振り返りで出た改善案はその週のうちにレビュー手順の文書へ反映し、新しく入ったメンバーにも最初の週にこの手順を説明するようにして";
  const { ctx, llm } = setup({ [PAGE_URL]: html });
  llm.answer("deep", answer({ summary, points: [{ text: point, implication: null }] }));
  const outcome = await readSubmission(ctx, config, submission(PAGE_URL));
  assert.ok(outcome.kind === "document");
  const kept = outcome.document.summary;
  assert.ok(Array.from(summary).length > PROSE_LIMITS.summary);
  assert.ok(Array.from(kept).length <= PROSE_LIMITS.summary && summary.startsWith(kept), kept);
  assert.ok(kept.endsWith("。"), kept);
  const [block] = outcome.document.blocks;
  assert.ok(block?.kind === "points");
  const text = block.items[0]?.text ?? "";
  assert.ok(Array.from(point).length > PROSE_LIMITS.point);
  assert.ok(Array.from(text).length <= PROSE_LIMITS.point, text);
  // The fragment has no end of its own, so it is cut at its last clause mark within the limit.
  const clause = "さらに週に一度は見逃しの記録を全員で振り返る時間を設け";
  assert.equal(text, `${point.slice(0, point.indexOf(clause) + clause.length)}…`);
});

test("a reading keeps every point the model gives, and the schema refuses only a runaway answer", async () => {
  assert.ok(!/at most \w+ points/u.test(deepSystem(config.profile, testLocale("en"))));
  const points = Array.from({ length: POINTS_BUDGET + 1 }, (_, index) => ({
    text: `ポイント ${index + 1}。`,
    implication: null,
  }));
  assert.equal(deepSchema.safeParse(answer({ points })).success, false);
  assert.equal(
    deepSchema.safeParse(answer({ points: points.slice(0, POINTS_BUDGET) })).success,
    true,
  );
  const kept = points.slice(0, 9);
  const { ctx, llm } = setup({ [PAGE_URL]: html });
  llm.answer("deep", answer({ points: kept }));
  const outcome = await readSubmission(ctx, config, submission(PAGE_URL));
  assert.ok(outcome.kind === "document");
  const [block] = outcome.document.blocks;
  assert.ok(block?.kind === "points");
  assert.deepEqual(
    block.items.map((item) => item.text),
    kept.map((point) => point.text),
  );
});

test("model errors pass through for the engine to retry", async () => {
  const { ctx, llm } = setup({ [PAGE_URL]: html });
  llm.fail("deep", new AppError("ai_paused", "paused"));
  await assert.rejects(readSubmission(ctx, config, submission(PAGE_URL)), { code: "ai_paused" });
});

test("golden: the reading prompt's hash", async () => {
  const system = deepSystem(config.profile, testLocale("en"));
  for (const line of RUBRIC_INSTRUCTIONS) assert.ok(system.includes(line));
  assert.ok(system.includes(insightInstructions(PROSE_LIMITS.implication)));
  for (const line of BRIEF) assert.ok(system.includes(line));
  assert.ok(system.includes(outputLanguage("English")));
  assert.ok(!system.includes("rewrite any other English phrase"));
  for (const id of ["ja", "zh-CN"] as const) {
    assert.ok(
      deepSystem(config.profile, testLocale(id)).includes(outputLanguage(LANGUAGE_NAMES[id])),
    );
  }
  assert.ok(system.includes("does not count toward that number"));
  assert.ok(system.includes("Never put a required step in a second sentence"));
  assert.ok(system.includes("When text is null, say in summary that the page could not be read."));
  for (const limit of [PROSE_LIMITS.summary, PROSE_LIMITS.point, PROSE_LIMITS.implication]) {
    assert.ok(system.includes(hardLimit(limit)), `the prompt hides the ${limit}-character limit`);
  }
  assert.equal(await promptHash(system, deepSchema), GOLDEN_DEEP_HASH);
});

test("a deployment's readers replace the default ones in the reading", () => {
  const custom = parseConfig({
    access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" },
    profile: { readers: "the readers of a placeholder site" },
  });
  const system = deepSystem(custom.profile, testLocale("en"));
  assert.ok(system.includes("a news site read by the readers of a placeholder site. "));
  assert.ok(!system.includes(config.profile.readers));
});
