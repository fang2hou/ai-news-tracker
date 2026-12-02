import assert from "node:assert/strict";
import { test } from "node:test";

import { markdownLines, markdownText, plainLine, truncate } from "./text.ts";

const ZWSP = "​";

test("mentions are broken by a zero-width space", () => {
  assert.equal(markdownText("@everyone and @here", 100), `@${ZWSP}everyone and @${ZWSP}here`);
  assert.equal(
    markdownText("<@123> <@&456> <#789>", 100),
    `\\<@${ZWSP}123\\> \\<@${ZWSP}&456\\> \\<\\#789\\>`,
  );
  assert.equal(plainLine("ping @everyone", 100), `ping @${ZWSP}everyone`);
});

test("a masked link cannot form and an address is not linked", () => {
  assert.equal(
    markdownText("[click](https://evil.example)", 100),
    `\\[click\\](h${ZWSP}ttps://evil.example)`,
  );
  assert.equal(markdownText("see www.example.com", 100), `see w${ZWSP}ww.example.com`);
  assert.equal(plainLine("http://x.example", 100), `h${ZWSP}ttp://x.example`);
});

test("markup that would break the layout is escaped", () => {
  assert.equal(
    markdownText("**bold** _it_ ~~s~~ ||spoiler||", 100),
    "\\*\\*bold\\*\\* \\_it\\_ \\~\\~s\\~\\~ \\|\\|spoiler\\|\\|",
  );
  assert.equal(markdownText("# heading", 100), "\\# heading");
  assert.equal(markdownText("> quote", 100), "\\> quote");
  assert.equal(markdownText("-# subtext", 100), "-\\# subtext");
  assert.equal(markdownText("- item", 100), `-${ZWSP} item`);
  assert.equal(markdownText("1. item", 100), `1.${ZWSP} item`);
  assert.equal(markdownText("a\\b", 100), "a\\\\b");
});

test("newlines and control characters collapse into one line", () => {
  assert.equal(markdownText("a\n\n# b‮\u0007c", 100), "a \\# bc");
});

test("a balanced code span passes through and a stray backtick is escaped", () => {
  assert.equal(markdownText("run `npm i` now", 100), "run `npm i` now");
  assert.equal(markdownText("a ` b", 100), "a \\` b");
  assert.equal(markdownText("``` fence", 100), "\\`\\`\\` fence");
});

test("trimming never splits an escape or a surrogate pair and ends with an ellipsis", () => {
  assert.equal(markdownText("abc*def", 5), "abc…");
  assert.equal(markdownText("abcd", 4), "abcd");
  assert.equal(markdownText("abcde", 4), "abc…");
  assert.equal(truncate("ab😀cd", 4), "ab…");
  assert.equal(markdownText("😀😀😀", 4), "😀…");
  assert.equal(markdownText("x", 0), "");
  for (let limit = 0; limit < 40; limit += 1) {
    const out = markdownText("a*b_c @d 😀 `e` [f]", limit);
    assert.ok(out.length <= limit);
    assert.ok(!out.endsWith("\\…"), out);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u.test(out), out);
  }
});

test("lines keep their breaks and are escaped one by one", () => {
  assert.equal(markdownLines("# one\n\n@two", 100), `\\# one\n@${ZWSP}two`);
  assert.ok(markdownLines("a\n".repeat(100), 20).length <= 20);
});

test("a cut keeps an emoji sequence whole", () => {
  const family = "👨‍👩‍👧";
  assert.equal(truncate(`a${family}b`, family.length), "a…");
  assert.equal(markdownText(`${family}${family}`, family.length + 1), `${family}…`);
});

test("a cut ends between words or after a clause mark, not inside a word", () => {
  const point = `Auto-compact now starts at about 400K tokens on most 1M-context models ${"and keeps more headroom in long sessions ".repeat(8)}`;
  const cut = markdownText(point, 300);
  assert.ok(cut.length <= 300 && cut.endsWith("…"), cut);
  assert.ok(point.startsWith(`${cut.slice(0, -1)} `), cut);
  assert.equal(
    markdownText("钩子并行运行，缓存共享，日志迁移到新的目录下面", 13),
    "钩子并行运行，缓存共享…",
  );
});
