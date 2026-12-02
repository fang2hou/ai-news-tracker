import assert from "node:assert/strict";
import { test } from "node:test";

import { mrkdwnLines, mrkdwnText, plainText, richText } from "./text.ts";

const ZWSP = "​";

test("the three entities are escaped, so text cannot form a link, a mention or a date", () => {
  assert.equal(
    mrkdwnText("<!here> <@U123|x> <!date^1^{date}|d> a & b", 200),
    `&lt;!here&gt; &lt;@${ZWSP}U123|x&gt; &lt;!date^1^{date}|d&gt; a &amp; b`,
  );
});

test("typed mentions, addresses and formatting marks are broken", () => {
  assert.equal(mrkdwnText("@here and @channel", 100), `@${ZWSP}here and @${ZWSP}channel`);
  assert.equal(
    mrkdwnText("see https://evil.example and www.evil.example", 100),
    `see h${ZWSP}ttps://evil.example and w${ZWSP}ww.evil.example`,
  );
  assert.equal(
    mrkdwnText("*bold* _it_ ~s~ `c`", 100),
    `${ZWSP}*bold${ZWSP}* ${ZWSP}_it${ZWSP}_ ${ZWSP}~s${ZWSP}~ ${ZWSP}\`c${ZWSP}\``,
  );
});

test("text is one clean line, and a cut never splits an entity or a grapheme", () => {
  assert.equal(plainText(` a\n\tb${String.fromCodePoint(0x20_2e)}c\u0007 `), "a bc");
  assert.equal(mrkdwnText("aaa&&&", 9), "aaa&amp;…");
  assert.equal(mrkdwnText("ab👩‍👩‍👧‍👦cd", 4), "ab…");
  for (const limit of [1, 2, 5, 13, 40]) {
    assert.ok(mrkdwnText("x<y & z> 👍🏽 *w* @a https://b.c".repeat(3), limit).length <= limit);
  }
});

test("lines keep their breaks and fit the limit together", () => {
  assert.equal(mrkdwnLines("first <x>\n\nsecond", 100), "first &lt;x&gt;\nsecond");
  assert.ok(mrkdwnLines("line\n".repeat(100), 50).length <= 50);
});

test("rich text keeps markup characters as written and makes code spans code", () => {
  assert.deepEqual(richText("Run `npm i` & <b>", 100), [
    { type: "text", text: "Run " },
    { type: "text", text: "npm i", style: { code: true } },
    { type: "text", text: " & <b>" },
  ]);
  assert.deepEqual(richText("New", 100, true), [
    { type: "text", text: "New", style: { bold: true } },
  ]);
});

test("rich text breaks mentions and addresses", () => {
  assert.deepEqual(richText("@here see https://x.example", 100), [
    { type: "text", text: `@${ZWSP}here see h${ZWSP}ttps://x.example` },
  ]);
});

test("rich text is one line, and a cut keeps a code span and a grapheme whole", () => {
  assert.deepEqual(richText("a\n\tb", 100), [{ type: "text", text: "a b" }]);
  const cut = richText("ab `code` cd 👩‍💻👩‍💻", 6);
  assert.deepEqual(cut, [{ type: "text", text: "ab…" }]);
  const emoji = richText("👩‍💻👩‍💻👩‍💻", 8);
  assert.deepEqual(emoji, [{ type: "text", text: "👩‍💻…" }]);
  assert.deepEqual(richText(" \u0007 ", 10), []);
});

test("a cut ends between words or after a clause mark, not inside a word", () => {
  const point = `Auto-compact now starts at about 400K tokens on most 1M-context models ${"and keeps more headroom in long sessions ".repeat(8)}`;
  const cut = mrkdwnText(point, 300);
  assert.ok(cut.length <= 300 && cut.endsWith("…"), cut);
  assert.ok(point.startsWith(`${cut.slice(0, -1)} `), cut);
  assert.deepEqual(richText("把 `a.b` 设为开启，然后重启代理，再检查日志里的报错", 19), [
    { type: "text", text: "把 " },
    { type: "text", text: "a.b", style: { code: true } },
    { type: "text", text: " 设为开启，然后重启代理…" },
  ]);
});
