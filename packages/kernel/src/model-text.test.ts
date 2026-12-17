import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { cleanModelText, fitSentences } from "./model-text.ts";

test("leaves plain prose and code spans as they are", () => {
  assert.equal(
    cleanModelText("Run `claude auth login` once; `todo.backend` now defaults to `sqlite`."),
    "Run `claude auth login` once; `todo.backend` now defaults to `sqlite`.",
  );
});

test("removes addresses and keeps the words of links", () => {
  assert.equal(
    cleanModelText("See the [release notes](https://example.com/notes) for details."),
    "See the release notes for details.",
  );
  assert.equal(cleanModelText("Docs at https://example.com/a, mirrored."), "Docs at, mirrored.");
  assert.equal(cleanModelText("Read it (https://example.com/x) today."), "Read it today.");
  assert.equal(cleanModelText("Read <https://example.com/x> now."), "Read now.");
  assert.equal(cleanModelText("Try www.example.org first."), "Try first.");
  assert.equal(
    cleanModelText("A ![diagram](https://x.test/a.png) shows it."),
    "A diagram shows it.",
  );
  assert.equal(cleanModelText("Per [the guide][2], yes."), "Per the guide, yes.");
  assert.equal(cleanModelText("详见https://example.com/文档，已修复。"), "详见，已修复。");
});

test("treats a code span that holds an address as prose", () => {
  assert.equal(cleanModelText("Set `https://evil.test/x` as the base."), "Set as the base.");
});

test("removes mentions and broadcast pings", () => {
  assert.equal(
    cleanModelText("Ping <@123456> and <@&42> in <#99>, <!here> @everyone @here."),
    "Ping and in, everyone here.",
  );
});

test("removes markdown and HTML markup", () => {
  assert.equal(
    cleanModelText("## **Breaking**: _the_ ~~old~~ flag is gone"),
    "Breaking: the old flag is gone",
  );
  assert.equal(cleanModelText("- one\n- two\n> three"), "one two three");
  assert.equal(cleanModelText("```bash\nnpm i\n```"), "npm i");
  assert.equal(
    cleanModelText('A <a href="https://x.test">link</a> and <b>bold</b>.'),
    "A link and bold.",
  );
  assert.equal(
    cleanModelText("Keep snake_case and 2*3 and a < b."),
    "Keep snake_case and 2*3 and a < b.",
  );
});

test("removes citation markers and appended citations", () => {
  assert.equal(
    cleanModelText("Sessions resume after a crash [1]."),
    "Sessions resume after a crash.",
  );
  assert.equal(cleanModelText("Faster startup.[citation:2] 【3】"), "Faster startup.");
  assert.equal(cleanModelText("Keeps a[0] intact."), "Keeps a[0] intact.");
  assert.equal(
    cleanModelText("Hooks now run in parallel. Source: https://example.com/notes"),
    "Hooks now run in parallel.",
  );
  assert.equal(cleanModelText("缓存命中率提升。来源：发布说明"), "缓存命中率提升。");
});

test("a caller that judges bracketed numbers itself may keep footnote markers, and every other caller loses them", () => {
  const text = "请把重试间隔设置为 [2]。会话在崩溃后恢复 [1]。【3】";
  assert.equal(cleanModelText(text), "请把重试间隔设置为。会话在崩溃后恢复。");
  assert.equal(cleanModelText(text, undefined, { keepFootnotes: true }), text);
  for (const end of ["超时上限 [30]", "设置为 [7, 9].", "改为 [30, 60]。", "Uses a[0]"]) {
    assert.equal(cleanModelText(end, undefined, { keepFootnotes: true }), end);
  }
  assert.equal(cleanModelText("超时上限 [30]"), "超时上限");
  assert.equal(cleanModelText("Uses a[0]"), "Uses a[0");
  assert.equal(cleanModelText('正文完整。"]}', undefined, { keepFootnotes: true }), "正文完整。");
  assert.equal(
    cleanModelText("Sessions resume after a crash [1].", { limit: 200, locale: "en" }),
    "Sessions resume after a crash.",
  );
});

test("removes invisible and bidirectional control characters", () => {
  assert.equal(cleanModelText("safe\u202etxt.exe\u200b and\u0007 fine"), "safe txt.exe and fine");
  assert.equal(cleanModelText("👩\u200d💻 ready"), "👩\u200d💻 ready");
});

test("returns null when nothing readable is left", () => {
  for (const input of [
    "",
    "   ",
    "https://example.com",
    "[](https://example.com)",
    "<@123>",
    "}]",
    "implication",
    "the same thing ".repeat(10),
  ]) {
    assert.equal(cleanModelText(input), null, input);
  }
});

test("strips the JSON punctuation of a structured-output slip", () => {
  assert.equal(cleanModelText('A new review mode."}]'), "A new review mode.");
});

// A summary that ran past its bound in production, where the provider's schema-constrained
// decoding cut it after "Not even by the"; here it runs on as the model would have written it.
const RAN_LONG =
  "亚马逊发布 Ergo，自称快速、低成本的开源权重模型，权重可下载。讨论焦点不在性能，而在许可证禁止改造权重绕过安全措施，因此它是否配得上“开源”二字。讨论摘要：多数人质疑“开源”的说法，认为许可条款既不满足开源定义，也拦不住真想作恶的人，只是律师写的免责话术；另有部分人对极其常规的架构感兴趣，猜测简单实现是为自家芯片铺路。立场：反对——“This isn't an open-weight license. Not even by the usual definitions.”";

test("fitSentences keeps whole leading sentences within the limit", () => {
  assert.equal(
    fitSentences(RAN_LONG, 180, "zh-CN"),
    "亚马逊发布 Ergo，自称快速、低成本的开源权重模型，权重可下载。讨论焦点不在性能，而在许可证禁止改造权重绕过安全措施，因此它是否配得上“开源”二字。讨论摘要：多数人质疑“开源”的说法，认为许可条款既不满足开源定义，也拦不住真想作恶的人，只是律师写的免责话术；另有部分人对极其常规的架构感兴趣，猜测简单实现是为自家芯片铺路。",
  );
  assert.equal(
    fitSentences("Hooks run in parallel. The cache is shared. Logs move.", 45, "en"),
    "Hooks run in parallel. The cache is shared.",
  );
});

test("fitSentences leaves a text within the limit as it is", () => {
  assert.equal(fitSentences("没有句号的短句", 220, "zh-CN"), "没有句号的短句");
  assert.equal(fitSentences("One. Two", 8, "en"), "One. Two");
});

test("fitSentences keeps a first sentence that alone is over the limit whole", () => {
  assert.equal(
    fitSentences("A first sentence that runs long. Then more.", 10, "en"),
    "A first sentence that runs long.",
  );
});

test("cleanModelText holds the cleaned text to a fit", () => {
  assert.equal(
    cleanModelText("Run `a.b` now. See https://example.com for more.", { limit: 16, locale: "en" }),
    "Run `a.b` now.",
  );
  assert.equal(cleanModelText("https://example.com", { limit: 16, locale: "en" }), null);
});

test("fitSentences never splits a balanced code span into sentences", () => {
  // Each limit sits between the span's first half and the whole first sentence, so a split inside
  // the span would leave an unbalanced backtick.
  for (const [text, limit, locale, kept] of [
    ["Set `x. Y` to on. Then restart the agent.", 12, "en", "Set `x. Y` to on."],
    ["把 `a。b` 设为开启。然后重启代理。", 12, "zh-CN", "把 `a。b` 设为开启。"],
    ["`foo！bar` を有効にする。それから再起動する。", 16, "ja", "`foo！bar` を有効にする。"],
  ] as const) {
    assert.equal(fitSentences(text, limit, locale), kept, text);
  }
});

test("fitSentences cuts a fragment a length bound left unfinished at a clause, with an ellipsis", () => {
  assert.equal(
    fitSentences(
      "亚马逊发布开放权重模型 Ergo，主打速度和低成本，评论质疑开放名不副实，并讨论其朴素架构与自研芯片的关系以及每百万",
      40,
      "zh-CN",
    ),
    "亚马逊发布开放权重模型 Ergo，主打速度和低成本，评论质疑开放名不副实…",
  );
  assert.equal(
    fitSentences(
      "The license forbids removing the safety tuning and commenters argue that makes the open label wrong and Not even by the",
      60,
      "en",
    ),
    "The license forbids removing the safety tuning and…",
  );
  assert.equal(fitSentences("A `very.long.code.span` here", 10, "en"), "A…");
});

test("fitSentences counts code points, as a zod string bound does", () => {
  const text = "🚀🚀🚀 ships. More.";
  assert.equal(text.length, 19);
  assert.equal(z.string().max(16).safeParse(text).success, true);
  assert.equal(fitSentences(text, 16, "en"), text);
  assert.equal(fitSentences("🚀🚀🚀 ships. More!!", 16, "en"), "🚀🚀🚀 ships.");
});

test("fitSentences keeps a code span longer than the limit whole and drops the unfinished words after it", () => {
  const command =
    "`pnpm --dir deployments/personal exec wrangler d1 execute ai-news-tracker --remote --command select`";
  assert.equal(
    fitSentences(
      `${command} now fails on the first run and has to be run again with the`,
      60,
      "en",
    ),
    `${command}…`,
  );
});

test("fitSentences does not end a sentence at a title or an initial", () => {
  assert.equal(
    fitSentences("He met Dr. Smith. Then more words follow here, many of them.", 12, "en"),
    "He met Dr. Smith.",
  );
  assert.equal(
    fitSentences(
      "The review was led by Dr. Smith, who ran the agent on every pull request for six weeks and",
      40,
      "en",
    ),
    "The review was led by Dr. Smith, who…",
  );
  assert.equal(
    fitSentences("It was run by John F. Kennedy on all repositories. Then more.", 30, "en"),
    "It was run by John F. Kennedy on all repositories.",
  );
  assert.equal(
    fitSentences("J. K. Rowling reviewed every diff. Then more.", 20, "en"),
    "J. K. Rowling reviewed every diff.",
  );
});

// The point budget a card reads at.
const POINT = 180;

test("at the point budget, a cut that ends at an abbreviation's period still gets an ellipsis", () => {
  const head =
    "This agent now asks before it rewrites a file outside the current workspace, and the review queue shows every request it made during this run up to now, which was asked for by";
  const text = `${head} Dr. Smith and the platform team after the migration of the monorepo to the new layout last spring`;
  assert.equal(Array.from(`${head} Dr.`).length, POINT - 1);
  assert.equal(fitSentences(text, POINT, "en"), `${head} Dr.…`);
});

test("at the point budget, a sentence ending in a label such as option B. is a whole sentence", () => {
  const first =
    "Setting `review.mode` to strict makes the agent run the full test suite before it proposes any diff, and the old behaviour stays available for teams that prefer this as option B.";
  const text = `${first} Most commenters said the default should stay as it is, because the full suite takes several minutes on a large repository and the agent waits for it on every single change.`;
  assert.equal(Array.from(first).length, 178);
  assert.ok(Array.from(text).length > 280);
  assert.equal(fitSentences(text, POINT, "en"), first);
});
