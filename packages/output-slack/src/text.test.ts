import assert from "node:assert/strict";
import { test } from "node:test";

import { mrkdwnLines, mrkdwnText, plainText } from "./text.ts";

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
