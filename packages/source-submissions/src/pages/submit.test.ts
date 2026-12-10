import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId } from "@tracker/engine";
import type { Entry, Identity, LocaleId, PageContext, Reading } from "@tracker/engine";
import { manualClock, memorySourceState, memoryStore } from "@tracker/engine/memory";
import {
  TEST_EPOCH,
  documentRow,
  entryRow,
  fakeHash,
  readingRow,
  recordingLogger,
} from "@tracker/engine/testing";
import { pack } from "@tracker/locale";

import { parseConfig } from "../config.ts";
import type { SubmissionsOptions } from "../config.ts";
import type { Facts } from "../facts.ts";
import type { Judgment } from "../judgment.ts";
import { PAGE_LABELS } from "../labels.ts";
import { remember } from "../recent.ts";
import { submitPage } from "./submit.ts";

const MINUTE = 60_000;
const PASSPHRASE: SubmissionsOptions = { access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" } };
const OWNER: Identity = { id: "owner", name: "オーナー" };
const PAGE = new URL("https://news.example.com/s/submissions/");

const judged = (fit: number, impact: number, substance: number, evidence: number): Judgment => ({
  fit: { score: fit, why: "AI 開発の話題ではありません" },
  impact: { score: impact, why: "仕事の進め方は変わりません" },
  substance: { score: substance, why: "個人の感想が中心です" },
  evidence: { score: evidence, why: "実体験にもとづいています" },
});

interface Seed {
  readonly url: string;
  readonly at: number;
  readonly name?: string;
  readonly state:
    | "pending"
    | "reading"
    | "declined"
    | "published"
    | "promoted"
    | "nothing"
    | "failed";
  readonly headline?: string;
  readonly judgment?: Judgment;
}

async function setup(seeds: readonly Seed[], recentOnly = seeds) {
  const clock = manualClock(TEST_EPOCH);
  const store = memoryStore();
  const state = memorySourceState(clock)("submissions");
  for (const seed of seeds) {
    const id = await entryId("submissions", seed.url);
    const readingId = fakeHash(`reading:${seed.url}`);
    const facts: Facts = {
      note: null,
      submitter: seed.name === undefined ? null : { id: seed.name, name: seed.name },
    };
    const listed = seed.state === "published" || seed.state === "promoted";
    const read = seed.state !== "pending" && seed.state !== "reading" && seed.state !== "failed";
    const entry: Entry = entryRow({
      source: "submissions",
      key: seed.url,
      url: seed.url,
      title: seed.url,
      id,
      facts,
      firstSeenAt: seed.at,
      status:
        seed.state === "pending"
          ? "queued"
          : seed.state === "reading"
            ? "reading"
            : listed
              ? "listed"
              : seed.state === "failed"
                ? "failed"
                : "discarded",
      outcome:
        seed.state === "pending" || seed.state === "reading" || seed.state === "failed"
          ? null
          : listed
            ? "notify"
            : "discard",
      tier: listed ? 1 : null,
      readingId: read ? readingId : null,
      listedAt: listed ? seed.at + MINUTE : null,
      readRevision: read ? 1 : 0,
    });
    await store.insertEntry(entry);
    if (read) {
      const reading: Reading =
        seed.state === "nothing"
          ? readingRow({
              id: readingId,
              entryId: id,
              document: null,
              judgment: null,
              nothingReason: "nothing_to_read",
            })
          : readingRow({
              id: readingId,
              entryId: id,
              document: { ...documentRow(), headline: seed.headline ?? "見出し" },
              judgment: seed.judgment ?? judged(1, 0, 1, 2),
            });
      await store.putReading(reading);
    }
  }
  for (const seed of recentOnly) {
    await remember(
      state,
      { key: seed.url, at: seed.at, entryId: await entryId("submissions", seed.url) },
      50,
    );
  }
  const context = (locale: LocaleId = "ja", identity: Identity | null = null): PageContext => ({
    now: () => TEST_EPOCH,
    locale: pack(locale),
    timeZone: "Asia/Tokyo",
    log: recordingLogger(),
    sitePath: (path) => path,
    state,
    identity,
    entries: {
      get: async (key) => store.getEntry(await entryId("submissions", key)),
      async reading(key) {
        const entry = await store.getEntry(await entryId("submissions", key));
        return entry?.readingId === null || entry === null
          ? null
          : store.getReading(entry.readingId);
      },
      deliveries: async (key) => store.listDeliveries(await entryId("submissions", key)),
    },
  });
  return { context };
}

const DESIGN: readonly Seed[] = [
  {
    url: "https://diary.example.com/new-keyboard",
    at: TEST_EPOCH - 10 * MINUTE,
    name: "高橋",
    state: "declined",
    headline: "新しいキーボードを買った話",
    judgment: judged(1, 0, 1, 2),
  },
  {
    url: "https://notes.example.com/long-running-agents",
    at: TEST_EPOCH - 60 * MINUTE,
    name: "佐藤",
    state: "pending",
  },
  {
    url: "https://blog.example.com/small-model-review",
    at: TEST_EPOCH - 25 * 60 * MINUTE,
    name: "鈴木",
    state: "published",
    headline: "小さなモデルでコードレビューを自動化した記録",
    judgment: judged(3, 2, 3, 3),
  },
];

async function render(options: SubmissionsOptions, ctx: PageContext, query = ""): Promise<string> {
  const body = await submitPage(parseConfig(options)).render(ctx, {
    url: new URL(`${PAGE.href}${query}`),
  });
  assert.equal(body.title, PAGE_LABELS[ctx.locale.id].nav);
  // Without the whitespace the templates are laid out with, so a formatter cannot break a test.
  return String(body.html)
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/\s+>/gu, ">")
    .replaceAll(/>\s+/gu, ">")
    .replaceAll(/\s+</gu, "<");
}

const rowOf = (markup: string, index: number): string =>
  markup.split(`<li class="recent-row`)[index + 1]?.split("</li>")[0] ?? "";

test("the page holds the design's form, criteria and recent submissions with their statuses", async () => {
  const { context } = await setup(DESIGN);
  const markup = await render(PASSPHRASE, context());
  const ja = PAGE_LABELS.ja;
  assert.match(
    markup,
    /<div class="edge-title on-gold"><h1><span>気になる記事を投稿する<\/span><\/h1>/u,
  );
  assert.match(markup, /<form class="post-form" method="post" action="\/s\/submissions\/submit">/u);
  for (const text of [
    ja.url,
    ja.note,
    ja.notePlaceholder,
    ja.passphrase,
    ja.submit,
    ja.criteriaTitle,
    ...ja.criteria,
    ja.recentTitle,
  ]) {
    assert.ok(markup.includes(text), text);
  }
  assert.match(
    markup,
    /name="url" type="url" placeholder="https:\/\/" required autocomplete="url" maxlength="2048"/u,
  );
  assert.match(markup, /name="note" rows="4" placeholder="[^"]+" maxlength="4000"/u);
  assert.match(
    markup,
    /name="passphrase" type="password" required autocomplete="current-password"/u,
  );

  const first = rowOf(markup, 0);
  assert.ok(first.includes("新しいキーボードを買った話"));
  assert.ok(first.includes(`<span class="recent-by">高橋</span>`));
  assert.ok(first.includes(">10分前</time>"));
  assert.ok(first.includes(`<summary aria-controls="`) && first.includes(">見送り</summary>"));
  const second = rowOf(markup, 1);
  assert.ok(second.includes("notes.example.com/long-running-agents"));
  assert.ok(second.includes(">審査待ち</summary>"));
  assert.ok(second.includes(`<p class="card-reason">審査を待っています。</p>`));
  assert.ok(second.includes(`data-review-state="queued"`));
  assert.ok(!second.includes("card-rows"));
  const third = rowOf(markup, 2);
  assert.ok(third.includes(">掲載</summary>"));
  assert.match(
    third,
    /<a href="\/e\/[0-9a-f]{64}">小さなモデルでコードレビューを自動化した記録<\/a>/u,
  );
  assert.doesNotMatch(markup, /<script|<style|style="|\son[a-z]+=/u);
});

test("a running review reports its real state in every locale", async () => {
  const { context } = await setup([
    { url: "https://example.com/reading", at: TEST_EPOCH, state: "reading" },
  ]);
  for (const locale of ["ja", "zh-CN", "en"] as const) {
    const markup = await render(PASSPHRASE, context(locale));
    assert.ok(markup.includes('data-review-state="reading"'));
    assert.ok(markup.includes(PAGE_LABELS[locale].reading));
  }
});

test("a declined card explains the weakest dimension, the rows and the bar; only an identity is offered the override", async () => {
  const { context } = await setup(DESIGN);
  const anonymous = rowOf(await render(PASSPHRASE, context()), 0);
  assert.ok(anonymous.includes(`<p class="card-title">見送りの理由</p>`));
  assert.ok(anonymous.includes(`<p class="card-reason">開発への影響が小さいと判断しました。</p>`));
  const rows = [
    ...anonymous.matchAll(
      /<dt>([^<]+)<\/dt>.*?<span class="score-value latin">(\d)<\/span><span class="score-why">([^<]+)<\/span>/gu,
    ),
  ].map((match) => `${match[1] ?? ""} ${match[2] ?? ""} ${match[3] ?? ""}`);
  assert.deepEqual(rows, [
    "テーマとの関連 1 AI 開発の話題ではありません",
    "開発への影響 0 仕事の進め方は変わりません",
    "内容の濃さ 1 個人の感想が中心です",
    "根拠の確かさ 2 実体験にもとづいています",
  ]);
  assert.equal((anonymous.match(/<i class="on"><\/i>/gu) ?? []).length, 4);
  assert.match(
    anonymous,
    /<span class="score-band-label">重要度<\/span><span class="score-band-value latin">1 \/ 5<\/span><span class="score-band-bar">掲載の目安は 3 以上<\/span>/u,
  );
  assert.ok(!anonymous.includes("やはり配信したい"));

  const owner = rowOf(await render(PASSPHRASE, context("ja", OWNER)), 0);
  assert.match(
    owner,
    /<form class="post-form post-form-block" method="post" action="\/s\/submissions\/force"><input type="hidden" name="url" value="https:\/\/diary\.example\.com\/new-keyboard" \/><button class="pill pill-primary" type="submit">やはり配信したい<\/button>/u,
  );
  // A published card has the same rows and never the button.
  assert.ok(!rowOf(await render(PASSPHRASE, context("ja", OWNER)), 2).includes("やはり配信したい"));
});

test("a published card says whether it met the bar or was sent anyway; unread ones say why only", async () => {
  const { context } = await setup([
    {
      url: "https://a.example.com/met",
      at: TEST_EPOCH - MINUTE,
      state: "published",
      judgment: judged(3, 2, 3, 3),
    },
    {
      url: "https://a.example.com/forced",
      at: TEST_EPOCH - 2 * MINUTE,
      state: "promoted",
      judgment: judged(1, 0, 1, 2),
    },
    { url: "https://a.example.com/empty", at: TEST_EPOCH - 3 * MINUTE, state: "nothing" },
    { url: "https://a.example.com/broken", at: TEST_EPOCH - 4 * MINUTE, state: "failed" },
  ]);
  const markup = await render(PASSPHRASE, context("ja", OWNER));
  assert.ok(
    rowOf(markup, 0).includes(
      `<p class="card-title">掲載の理由</p><p class="card-reason">掲載の目安を満たしました。</p>`,
    ),
  );
  assert.ok(
    rowOf(markup, 1).includes(
      `<p class="card-reason">目安には届きませんでしたが、配信しました。</p>`,
    ),
  );
  assert.ok(rowOf(markup, 1).includes("card-rows"));
  for (const [index, reason] of [
    [2, "ページを読み取れませんでした。"],
    [3, "審査を完了できませんでした。"],
  ] as const) {
    const row = rowOf(markup, index);
    assert.ok(row.includes(">見送り</summary>"));
    assert.ok(row.includes(`<p class="card-reason">${reason}</p>`), reason);
    assert.ok(!row.includes("card-rows") && !row.includes("score-band") && !row.includes("やはり"));
  }
  // Submitted without a name: none is shown.
  assert.ok(!markup.includes("recent-by"));
});

test("a reader sent back by an action sees that submission first and highlighted, even when it is older", async () => {
  const old: Seed = {
    url: "https://old.example.com/a",
    at: TEST_EPOCH - 90 * 24 * 60 * MINUTE,
    state: "declined",
  };
  const { context } = await setup([...DESIGN, old], DESIGN);
  const markup = await render(
    PASSPHRASE,
    context(),
    `?url=${encodeURIComponent("https://OLD.example.com/a#x")}`,
  );
  const first = rowOf(markup, 0);
  assert.match(first, /^ recent-current" id="s-[0-9a-f]{16}">/u);
  assert.ok(first.includes(`<details class="status-toggle">`));
  assert.equal((markup.match(/recent-current/gu) ?? []).length, 1);
  assert.equal((markup.match(/<li class="recent-row/gu) ?? []).length, 4);
  const plain = await render(PASSPHRASE, context());
  assert.ok(!plain.includes("recent-current") && !plain.includes(" open>"));
});

test("a form error shows on its field and keeps what was typed", async () => {
  const { context } = await setup([]);
  const typed = "http://localhost/x";
  const url = await render(PASSPHRASE, context(), `?error=url&url=${encodeURIComponent(typed)}`);
  assert.match(url, /value="http:\/\/localhost\/x" required/u);
  assert.match(
    url,
    /aria-invalid="true" aria-describedby="field-url-error" \/><p class="field-error" id="field-url-error">公開されているページの URL を入力してください<\/p>/u,
  );
  const passphrase = await render(
    PASSPHRASE,
    context(),
    "?error=passphrase&url=https%3A%2F%2Fa.example.com%2F",
  );
  assert.match(
    passphrase,
    /<p class="field-error" id="field-passphrase-error">合言葉が違います<\/p>/u,
  );
  const closed = await render(PASSPHRASE, context(), "?error=unavailable");
  assert.match(closed, /<p class="notice" role="status">いまは投稿を受け付けていません<\/p>/u);
  const unknown = await render(PASSPHRASE, context(), "?error=%3Cscript%3E&url=x");
  assert.ok(!unknown.includes("field-error") && !unknown.includes(`value="x"`));
  // Nothing in the recent list: the section is left out.
  assert.ok(!url.includes("recent-list"));
});

test("an identity deployment shows the form only to someone identified, and never a passphrase", async () => {
  const { context } = await setup(DESIGN);
  const nobody = await render({ access: "identity" }, context());
  assert.ok(
    !nobody.includes('<form class="post-form" method="post" action="/s/submissions/submit">'),
  );
  assert.ok(nobody.includes(PAGE_LABELS.ja.criteriaTitle) && nobody.includes("recent-list"));
  const owner = await render({ access: "identity" }, context("ja", OWNER));
  assert.ok(owner.includes(`action="/s/submissions/submit"`));
  assert.ok(owner.includes(`data-auth-required`));
  assert.ok(owner.includes(`data-session-expired`));
  assert.ok(!owner.includes(`name="passphrase"`));
  assert.ok(!nobody.includes(`data-auth-required`));
});

test("every locale has every word the page uses", async () => {
  const { context } = await setup([
    ...DESIGN,
    { url: "https://a.example.com/reading", at: TEST_EPOCH - MINUTE, state: "reading" },
    { url: "https://a.example.com/forced", at: TEST_EPOCH - 2 * MINUTE, state: "promoted" },
    { url: "https://a.example.com/empty", at: TEST_EPOCH - 3 * MINUTE, state: "nothing" },
  ]);
  for (const locale of ["en", "zh-CN"] as const) {
    const labels = PAGE_LABELS[locale];
    const markup = await render(PASSPHRASE, context(locale, OWNER));
    for (const text of [
      labels.title,
      labels.submit,
      labels.passphrase,
      labels.criteriaTitle,
      ...labels.criteria,
      labels.recentTitle,
      ...Object.values(labels.status),
      labels.cardTitle.declined,
      labels.cardTitle.published,
      labels.waiting,
      labels.reading,
      labels.reasons.impact,
      labels.reasons.passed,
      labels.reasons.promoted,
      labels.reasons.nothing,
      labels.importance,
      labels.force,
    ]) {
      assert.ok(markup.includes(text.replaceAll("'", "&#39;")), `${locale}: ${text}`);
    }
  }
});

const panel = (markup: string): string =>
  markup.split(`<aside class="side-panel"`)[1]?.split("</aside>")[0] ?? "";
const code = (markup: string): unknown =>
  JSON.parse(
    (panel(markup).split(`<code>`)[1]?.split(`</code>`)[0] ?? "")
      .replaceAll("<wbr />", "")
      .replaceAll("&quot;", `"`)
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">"),
  );

const tools = (markup: string): string[] =>
  [...panel(markup).matchAll(/<dt>([a-z_]+)<\/dt><dd>([^<]+)<\/dd>/gu)].map(
    (match) => `${match[1] ?? ""} ${match[2] ?? ""}`,
  );

test("the MCP panel shows the configuration for this site's endpoint and only the tools the reader can call", async () => {
  const { context } = await setup(DESIGN);
  const withToken: SubmissionsOptions = {
    access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE", mcpTokenSecret: "SUBMISSIONS_MCP_TOKEN" },
  };
  const anonymous = await render(withToken, context());
  assert.ok(
    panel(anonymous).includes(`<h2 id="mcp-title" class="side-title">MCP から投稿する</h2>`),
  );
  assert.ok(
    panel(anonymous).includes("エディタやエージェントから、会話の流れのまま投稿できます。"),
  );
  assert.deepEqual(code(anonymous), {
    mcpServers: {
      "ai-news-tracker": {
        url: "https://news.example.com/s/submissions/mcp",
        headers: { Authorization: "Bearer <token>" },
      },
    },
  });
  assert.match(
    panel(anonymous),
    /<button class="pill pill-copy" type="button" data-copy="mcp-config" data-done="コピーしました" aria-live="polite" hidden>設定をコピー<\/button>/u,
  );
  assert.deepEqual(tools(anonymous), [
    "submit_item 記事を投稿する",
    "list_submissions 自分の投稿を確認する",
    "get_submission 審査の結果を見る",
  ]);
  assert.deepEqual(
    tools(await render(withToken, context("ja", OWNER))).at(-1),
    "force_publish 見送られた投稿を配信する",
  );

  const identity = await render({ access: "identity" }, context("ja", OWNER));
  assert.deepEqual(code(identity), {
    mcpServers: { "ai-news-tracker": { url: "https://news.example.com/s/submissions/mcp" } },
  });
  assert.ok(!(await render(PASSPHRASE, context())).includes("side-panel"));
});

test("on a site mounted under a path, every link and form on the page is under it", async () => {
  const { context } = await setup(DESIGN);
  const withToken: SubmissionsOptions = {
    access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE", mcpTokenSecret: "SUBMISSIONS_MCP_TOKEN" },
  };
  const ctx: PageContext = {
    ...context("ja", { id: "id-editor-0001", name: "編集者" }),
    sitePath: (path) => `/news${path}`,
  };
  const markup = await render(withToken, ctx);
  const local = [...markup.matchAll(/\b(?:href|action)="(\/[^"]*)"/gu)].map((match) => match[1]);
  assert.ok(local.includes("/news/s/submissions/submit"));
  assert.ok(local.includes("/news/s/submissions/force"));
  assert.ok(local.some((path) => /^\/news\/e\/[0-9a-f]{64}$/u.test(path ?? "")));
  for (const path of local) assert.ok(path?.startsWith("/news/"), path);
  assert.equal(
    (code(markup) as { mcpServers: Record<string, { url: string }> }).mcpServers["ai-news-tracker"]
      ?.url,
    "https://news.example.com/news/s/submissions/mcp",
  );
});

test("a recent submission's headline sets its code spans as code and escapes inside them", async () => {
  const { context } = await setup([
    {
      url: "https://diary.example.com/code",
      at: TEST_EPOCH - 10 * MINUTE,
      name: "高橋",
      state: "declined",
      headline: "`todo.backend` と `<b>&` の話",
      judgment: judged(1, 0, 1, 2),
    },
  ]);
  const markup = await render(PASSPHRASE, context());
  assert.match(
    rowOf(markup, 0),
    /<p class="recent-title"><code>todo\.backend<\/code>と<code>&lt;b&gt;&amp;<\/code>の話<\/p>/u,
  );
});
