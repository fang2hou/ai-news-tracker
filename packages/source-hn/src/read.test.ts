import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BRIEF,
  READER_PROFILE,
  hardLimit,
  insightInstructions,
  LANGUAGE_NAMES,
  outputLanguage,
} from "@tracker/editorial";
import { promptHash } from "@tracker/engine";
import type { Entry, GuardedFetch, LocaleId, PdfText, SourceState } from "@tracker/engine";
import { guardedFetch } from "@tracker/engine/egress";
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
import {
  POINTS_BUDGET,
  PROSE_LIMITS,
  deepPrompt,
  deepSchema,
  deepSystem,
  relevanceSchema,
  relevanceSystem,
} from "./prompt.ts";
import type { DeepAnswer } from "./prompt.ts";
import { NOTHING, originalStory, readHnStory, selectComments } from "./read.ts";
import { READING, readingKey, readingRowSchema } from "./state.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
const ID = 4242;
const PAGE = "https://example.com/story/4242";
const THREAD = "https://news.ycombinator.com/item?id=4242";

// The prompts' versions. A change to their text, the writing rules or the profile they include,
// or their response schema must show up here as a deliberate diff.
const GOLDEN_DEEP_HASH = "0aff8f653ec640ea5684161495f95376c38df8b0d2e85005a3d402c669e3a7df";
const GOLDEN_RELEVANCE_HASH = "ec877abcf2b68c22665b8b35187aa5d085e140953a7d6894a81962ab8398d73e";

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
        { side: "for", text: "It catches regressions early." },
        { side: "against", text: "It is slow on big repositories." },
        { side: "context", text: "One user found a flaky test with it." },
      ],
    },
    rubric: RUBRIC,
    ...over,
  };
}

interface Setup {
  readonly fetch?: GuardedFetch;
  readonly answer?: unknown;
  readonly locale?: LocaleId;
  readonly options?: HnOptions;
  readonly state?: SourceState;
  readonly entry?: Entry;
  readonly fail?: AppError;
  readonly pdfText?: PdfText;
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
    ...(setup.pdfText === undefined ? {} : { pdfText: setup.pdfText }),
  });
  const outcome = await readHnStory(ctx, config, setup.entry ?? entry());
  return { outcome, llm, blobs, state, fetch, log, config };
}

const userPrompt = (llm: ReturnType<typeof scriptedLlm>) =>
  JSON.parse(llm.requests[0]?.prompt ?? "null") as {
    title: string;
    hackerNews: { level: string | null; points: number; comments: number };
    url: string | null;
    piece: { title: string | null; text: string; truncated?: true } | null;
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
          { label: "For", text: "It catches regressions early." },
          { label: "Against", text: "It is slow on big repositories." },
          { label: "Context", text: "One user found a flaky test with it." },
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
  assert.deepEqual(prompt.hackerNews, { level: "H2", points: 140, comments: 40 });
  assert.deepEqual(originalStory(pinned ?? new Uint8Array()), {
    title: "Review mode",
    text: "Review mode\n\nVersion 2.4 runs the test suite before it proposes a diff.",
    discussion: [
      "It caught a regression for me on the first day.",
      "Same here, it found a flaky test & a real bug.",
      "Running the whole suite on every diff is slow on a big repository.",
    ],
  });
});

test("a story's original leaves out the earlier reading a refresh carries", () => {
  const evidence = deepPrompt({
    title: "Ask HN: Which agent do you use?",
    hackerNews: { level: null, points: 10, comments: 2 },
    url: null,
    piece: null,
    comments: [{ depth: 0, text: "Mostly the terminal one." }],
    prior: { summary: "An earlier summary.", points: ["An earlier point."], discussion: null },
  });
  assert.deepEqual(originalStory(new TextEncoder().encode(evidence)), {
    title: "Ask HN: Which agent do you use?",
    text: null,
    discussion: ["Mostly the terminal one."],
  });
  assert.throws(() => originalStory(new TextEncoder().encode("{}")), { code: "invalid_data" });
});

test("a story's original is marked truncated when the reading kept only the start of its page", () => {
  const evidence = {
    title: "A long post",
    piece: { title: "A long post", text: "The first part.", truncated: true },
    comments: [],
  };
  assert.deepEqual(originalStory(new TextEncoder().encode(JSON.stringify(evidence))), {
    title: "A long post",
    text: "The first part.",
    discussion: [],
    truncated: true,
  });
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
    const linked = log.records.filter((record) => record.event === "linked_page.read");
    assert.equal(linked.length, 1);
    assert.equal(linked[0]?.fields["pieceUsed"], false);
    assert.equal(linked[0]?.fields["fallback"], "discussion");
  }
});

const CHALLENGE = `<html><head><title>Just a moment...</title></head><body>
<script>window._cf_chl_opt={cType:'managed'};</script><p>Verifying you are human.</p></body></html>`;
const HTML = { "content-type": "text/html; charset=utf-8" };

test("a wall or a denial in front of the linked page never reaches the model", async () => {
  const pages: [CannedResponse, string][] = [
    [{ headers: HTML, body: CHALLENGE }, "challenge"],
    [
      { status: 403, headers: { ...HTML, "cf-mitigated": "challenge" }, body: ARTICLE },
      "challenge",
    ],
    [{ status: 401, headers: HTML, body: ARTICLE }, "denied"],
    [{ status: 403, headers: HTML, body: ARTICLE }, "denied"],
    [{ status: 429, headers: HTML, body: ARTICLE }, "rate_limited"],
    [{ status: 503, headers: HTML, body: ARTICLE }, "http_error"],
    [
      {
        headers: HTML,
        body: '<html><head><script src="/app.js"></script></head><body><div id="root"></div></body></html>',
      },
      "shell",
    ],
  ];
  for (const [page, reason] of pages) {
    const { outcome, llm, log } = await read({ fetch: upstream(page) });
    assert.equal(outcome.kind, "document", reason);
    const prompt = userPrompt(llm);
    assert.equal(prompt.piece, null, reason);
    assert.doesNotMatch(llm.requests[0]?.prompt ?? "", /Verifying|review mode runs/iu);
    const record = log.records.find((one) => one.event === "linked_page.read");
    assert.equal(record?.fields["reason"], reason);
  }
});

test("a gated link still leaves a text post's own body to read", async () => {
  const fetch = upstream({ headers: HTML, body: CHALLENGE });
  fetch.on(itemUrl(ID), story({ text: "We wrote up how review mode works." }));
  const { llm, log } = await read({ fetch });
  assert.deepEqual(userPrompt(llm).piece, {
    title: null,
    text: "We wrote up how review mode works.",
  });
  const record = log.records.find((one) => one.event === "linked_page.read");
  assert.equal(record?.fields["pieceUsed"], false);
  assert.equal(record?.fields["fallback"], "post_text");
});

test("an application shell's noscript article is the piece", async () => {
  const post = "Version 2.4 adds a review mode that runs the whole suite before any diff. ".repeat(
    4,
  );
  const { llm, log } = await read({
    fetch: upstream({
      headers: HTML,
      body: `<html><head><title>Topic</title><script src="/app.js"></script></head><body>
        <div id="root"></div><noscript><article><p>${post}</p></article></noscript></body></html>`,
    }),
  });
  assert.deepEqual(userPrompt(llm).piece, { title: "Topic", text: post.trim() });
  const record = log.records.find((one) => one.event === "linked_page.read");
  assert.deepEqual(
    [record?.fields["reason"], record?.fields["pieceUsed"], record?.fields["fallback"]],
    ["noscript", true, "none"],
  );
});

test("one linked page record is logged per reading, with a digest instead of the URL", async () => {
  const { log } = await read();
  const records = log.records.filter((record) => record.event === "linked_page.read");
  assert.equal(records.length, 1);
  assert.deepEqual(records[0]?.fields, {
    revision: 1,
    urlSha256: await sha256Hex(PAGE),
    stage: "page",
    reason: "document",
    statusClass: "2xx",
    status: 200,
    mediaFamily: "html",
    bytes: new TextEncoder().encode(ARTICLE).byteLength,
    chars: "Review mode\n\nVersion 2.4 runs the test suite before it proposes a diff.".length,
    truncated: false,
    elapsedMs: 0,
    pieceUsed: true,
    fallback: "none",
  });
  assert.doesNotMatch(JSON.stringify(log.records), /example\.com\/story/u);
});

test("an oversized linked page reaches the judge as an excerpt of the original", async () => {
  const api = upstream();
  const guarded = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async () => new Response(`${ARTICLE}outside the prefix`, { headers: HTML }),
  });
  const fetch: GuardedFetch = (url, init) => (url === PAGE ? guarded(url, init) : api(url, init));
  const { outcome, llm, log } = await read({
    fetch,
    options: { read: { pageBytes: ARTICLE.length } },
  });
  assert.equal(outcome.kind, "document");
  assert.deepEqual(userPrompt(llm).piece, {
    title: "Review mode",
    text: "Review mode\n\nVersion 2.4 runs the test suite before it proposes a diff.",
    truncated: true,
  });
  assert.match(llm.requests[0]?.system ?? "", /excerpt from the start of the linked page/u);
  assert.equal(
    log.records.find((record) => record.event === "linked_page.read")?.fields["truncated"],
    true,
  );
});

test("PDF text becomes evidence after comments are fetched and keeps the original source link", async () => {
  const fetch = upstream({
    body: "%PDF-1.7\n%%EOF\n",
    headers: { "content-type": "application/pdf" },
  });
  const { outcome, llm, log } = await read({
    fetch,
    pdfText: async () => {
      assert.ok(fetch.calls.some(({ url }) => url === itemUrl(5004)));
      return "Results from the report.";
    },
  });
  assert.equal(outcome.kind === "document" && outcome.document.links.source, PAGE);
  assert.deepEqual(userPrompt(llm).piece, { title: null, text: "Results from the report." });
  assert.equal(
    log.records.find(({ event }) => event === "linked_page.read")?.fields["reason"],
    "pdf",
  );
});

test("a comment fetch failure aborts before reading or converting the linked page", async () => {
  const fetch = upstream({
    body: "%PDF-1.7\n%%EOF\n",
    headers: { "content-type": "application/pdf" },
  });
  fetch.on(itemUrl(5001), new AppError("upstream_unavailable", "firebase down"));
  let conversions = 0;
  await assert.rejects(
    read({
      fetch,
      pdfText: async () => {
        conversions++;
        return "unused";
      },
    }),
    { code: "upstream_unavailable" },
  );
  assert.equal(conversions, 0);
  assert.equal(
    fetch.calls.some(({ url }) => url === PAGE),
    false,
  );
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
          { side: "for", text: "Good [link](https://evil.example/c)" },
          {
            side: "against",
            text: "![chart](https://evil.example/i.png) Slow on big repositories",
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
      { label: "For", text: "Good link" },
      { label: "Against", text: "chart Slow on big repositories" },
    ],
  });
  const prose = [
    document.headline,
    document.summary,
    ...document.blocks.flatMap((block) =>
      block.kind === "points"
        ? block.items.flatMap((item) => [item.text, item.note ?? ""])
        : [block.summary, ...block.stances.map((stance) => stance.text)],
    ),
  ];
  for (const text of prose) assert.ok(!/https?:|www\.|evil\.example|<|\*\*|\[/u.test(text), text);
});

// The story whose summary a provider cut at 220 characters in production, mid-quote; here each
// field runs past its length as the model writes it once the schema leaves it room.
const RUN_ON = {
  summary:
    "亚马逊发布 Ergo，自称快速、低成本的开源权重模型，权重可下载。讨论焦点不在性能，而在许可证禁止改造权重绕过安全措施，因此它是否配得上“开源”二字。讨论摘要：多数人质疑“开源”的说法，认为许可条款既不满足开源定义，也拦不住真想作恶的人，只是律师写的免责话术；另有部分人对极其常规的架构感兴趣，猜测简单实现是为自家芯片铺路。立场：反对者认为这连开放权重许可证都算不上，按通常的定义也不够格；支持者则说，大厂愿意放出权重本身就值得肯定，许可证的措辞只是法务的惯例写法。",
  point:
    "Bedrock 上每百万输出 token 收 3 美元，比同档模型便宜一截。评论者实测吞吐约每秒 258 个 token，没到宣称的 400。有人怀疑 400 这个数字是在最低推理档位下测的，换到默认档位就掉了不少。也有人指出基准只比 GLM 5.3 略好，谈不上领先，真要选型还得自己跑一遍常用任务再说。另外它目前只在美国东部的两个区域上线，其他区域的开放时间没有公布。",
  discussion:
    "多数人质疑“开源”的说法，认为许可条款既不满足开源定义，也拦不住真想作恶的人。另有部分人对极其常规的架构感兴趣，猜测简单实现是为自家芯片铺路。还有人核对了价格和实测吞吐，发现宣称的每秒 400 个 token 在默认档位下跑不出来。少数人觉得大厂愿意放出权重本身就值得肯定，许可证的措辞只是法务的惯例写法。整体情绪偏怀疑，但没有人否认它便宜。讨论最后落在一点：要不要用它，取决于许可证条款在自己的场景里是否真有约束力，以及默认档位下的速度够不够用。也有人提议等第三方基准出来再下结论，因为官方数字全部来自自家的评测集，没有任何独立复现，而评论区给出的几组实测和官方数字差距不小，一位在推理服务公司工作的评论者还说他们内部测下来延迟也偏高。",
  stance:
    "反对者认为许可证禁止改造权重绕过安全措施，这和开源定义直接冲突。按 OSI 的标准，任何对使用目的的限制都让它算不上开源。即便只叫开放权重，这样的条款也让人担心以后还会加更多限制，商用前得请法务逐条看过。另有人提醒，许可证还要求下游模型沿用同样的条款，这会一路带到微调后的版本，对想在它上面做产品的团队影响更大，而这一点官方公告里只字未提。还有人担心条款写得太宽，连做安全研究、测试越狱防护的人都可能被算作违约，这对学术用途是个不小的门槛。",
};

test("prose that runs past its length loses whole sentences, never ends mid-clause", async () => {
  const { outcome } = await read({
    locale: "zh-CN",
    answer: answer({
      summary: RUN_ON.summary,
      points: [{ text: RUN_ON.point, implication: null }],
      discussion: {
        summary: RUN_ON.discussion,
        stances: [{ side: "against", text: RUN_ON.stance }],
      },
    }),
  });
  assert.ok(outcome.kind === "document");
  const { document } = outcome;
  assert.equal(document.summary, RUN_ON.summary.slice(0, RUN_ON.summary.indexOf("立场：")));
  const [points, discussion] = document.blocks;
  assert.ok(points?.kind === "points" && discussion?.kind === "discussion");
  const fitted = [
    [RUN_ON.summary, document.summary, PROSE_LIMITS.summary],
    [RUN_ON.point, points.items[0]?.text ?? "", PROSE_LIMITS.point],
    [RUN_ON.discussion, discussion.summary, PROSE_LIMITS.discussion],
    [RUN_ON.stance, discussion.stances[0]?.text ?? "", PROSE_LIMITS.stance],
  ] as const;
  for (const [written, kept, limit] of fitted) {
    assert.ok(written.length > limit, written);
    assert.ok(kept.length > 0 && kept.length <= limit, kept);
    assert.ok(written.startsWith(kept), kept);
    assert.ok(kept.endsWith("。"), kept);
  }
});

test("the response schema leaves prose room past its asked length, so a provider never cuts it", () => {
  const over = answer({ summary: "x".repeat(PROSE_LIMITS.summary + 1) });
  assert.equal(deepSchema.safeParse(over).success, true);
  const runaway = answer({ summary: "x".repeat(PROSE_LIMITS.summary * 2 + 1) });
  assert.equal(deepSchema.safeParse(runaway).success, false);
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

test("a reading keeps every point the model gives, and the schema refuses only a runaway answer", async () => {
  const config = parseConfig({});
  assert.ok(!/at most \d+ points/u.test(deepSystem(config.profile, testLocale("en"))));
  const points = Array.from({ length: POINTS_BUDGET + 1 }, (_, index) => ({
    text: `Finding ${index + 1} of the piece.`,
    implication: null,
  }));
  assert.equal(deepSchema.safeParse(answer({ points })).success, false);
  const kept = points.slice(0, 9);
  const { outcome } = await read({ answer: answer({ points: kept }) });
  assert.ok(outcome.kind === "document");
  const [block] = outcome.document.blocks;
  assert.ok(block?.kind === "points");
  assert.deepEqual(
    block.items.map((item) => item.text),
    kept.map((point) => point.text),
  );
});

test("golden: the reading prompt's and the title screen's hashes", async () => {
  const config = parseConfig({});
  const system = deepSystem(config.profile, testLocale("en"));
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
  assert.ok(system.includes("This instruction alone decides what a refresh keeps and adds."));
  assert.ok(system.includes("the one case where a comment feeds a point on a refresh"));
  assert.ok(
    system.includes(
      `when the points already number ${POINTS_BUDGET}, it replaces the least important ordinary prior point`,
    ),
  );
  assert.ok(system.includes("from the piece's author or the project's maintainer"));
  // A title-only post has no linked page, so it must never be said to be unreadable.
  assert.ok(
    system.includes("and when url is set, note in summary that the linked page could not be read"),
  );
  for (const limit of Object.values(PROSE_LIMITS)) {
    assert.ok(system.includes(hardLimit(limit)), `the prompt hides the ${limit}-character limit`);
  }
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
  // The reader profile steers the reading's rubric only, so the screen, and with it what gets
  // read at all, does not move with it.
  for (const line of READER_PROFILE) {
    assert.ok(deepSystem(config.profile, testLocale("en")).includes(line));
    assert.ok(!relevanceSystem(config.profile).includes(line));
  }
  assert.ok(deepSystem(config.profile, testLocale("ja")).includes("Japanese"));
});

test("a deployment's readers open the title screen in place of the default ones", () => {
  const config = parseConfig({ profile: { readers: "the readers of a placeholder site" } });
  const screen = relevanceSystem(config.profile);
  assert.ok(screen.startsWith("You pick stories for the readers of a placeholder site. "));
  assert.ok(!screen.includes(parseConfig({}).profile.readers));
});

test("a linked page and a discussion that both give nothing log the attempt as falling back to nothing", async () => {
  const fetch = upstream({ status: 403, headers: HTML, body: ARTICLE });
  fetch.on(itemUrl(ID), story({ kids: [] }));
  const { outcome, log } = await read({ fetch });
  assert.equal(outcome.kind === "nothing" ? outcome.reason : "", NOTHING.noEvidence);
  const records = log.records.filter((record) => record.event === "linked_page.read");
  assert.deepEqual(
    records.map((record) => [record.fields["reason"], record.fields["fallback"]]),
    [["denied", "nothing"]],
  );
});
