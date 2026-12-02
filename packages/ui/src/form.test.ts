import assert from "node:assert/strict";
import { test } from "node:test";

import { dotList, hiddenField, postForm, textArea, textField } from "./form.ts";
import { html, renderToString } from "./html.ts";
import { scoreBand, scoreBar, scoreRow, statusCard } from "./review.ts";

const HOSTILE = `"><script>alert(1)</script>`;
const ESCAPED = "&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;";

// Markup without the whitespace the templates are laid out with, so a formatter cannot break a
// test.
const flat = async (markup: ReturnType<typeof html>): Promise<string> =>
  (await renderToString(markup))
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/\s+>/gu, ">")
    .replaceAll(/>\s+/gu, ">")
    .replaceAll(/\s+</gu, "<")
    .trim();

test("fields are labelled, carry only the attributes asked for, and escape every value", async () => {
  assert.equal(
    await flat(textField({ name: "url", label: "URL", type: "url", required: true })),
    `<div class="field"><label for="field-url">URL</label><input id="field-url" name="url" type="url" required /></div>`,
  );
  const hostile = await flat(
    textField({ name: "q", label: HOSTILE, placeholder: HOSTILE, value: HOSTILE, error: HOSTILE }),
  );
  assert.doesNotMatch(hostile, /<script/u);
  assert.match(hostile, /aria-invalid="true" aria-describedby="field-q-error"/u);
  assert.match(hostile, /<p class="field-error" id="field-q-error">&quot;/u);
  const area = await flat(textArea({ name: "note", label: "Note", value: HOSTILE, maxLength: 10 }));
  assert.ok(area.includes(`maxlength="10">${ESCAPED}</textarea>`), area);
  // A textarea's value starts right after its start tag: only the one newline a parser drops may
  // come between them.
  const raw = await renderToString(textArea({ name: "note", label: "Note", value: "x" }));
  assert.match(raw, />\n?x<\/textarea>/u);
  assert.equal(
    await flat(hiddenField("url", HOSTILE)),
    `<input type="hidden" name="url" value="${ESCAPED}" />`,
  );
  assert.equal(
    await flat(postForm("/s/x/y", html``, "Go", true)),
    `<form class="post-form post-form-block" method="post" action="/s/x/y"><button class="pill pill-primary" type="submit">Go</button></form>`,
  );
  assert.equal(
    await flat(dotList(["a", HOSTILE])),
    `<ul class="dot-list"><li>a</li><li>${ESCAPED}</li></ul>`,
  );
});

test("a status card is an empty disclosure beside its card, open only when asked", async () => {
  assert.equal(
    await flat(
      statusCard({ id: "c1", label: "見送り", tone: "declined", card: html`<p>card</p>` }),
    ),
    `<div class="status status-declined"><details class="status-toggle"><summary aria-controls="c1">見送り</summary></details><div class="status-card" id="c1"><p>card</p></div></div>`,
  );
  const open = await flat(
    statusCard({ id: "c2", label: HOSTILE, tone: "pending", card: html``, open: true }),
  );
  assert.match(open, /<details class="status-toggle" open>/u);
  assert.doesNotMatch(open, /<script/u);
});

test("a score is drawn as filled segments out of its maximum, with its row and band", async () => {
  assert.equal(
    await flat(scoreBar(2)),
    `<span class="score-bar" aria-hidden="true"><i class="on"></i><i class="on"></i><i></i></span>`,
  );
  assert.equal((await flat(scoreBar(0, 5))).match(/<i><\/i>/gu)?.length, 5);
  const row = await flat(scoreRow("Fit", 1, HOSTILE));
  assert.match(row, /<dt>Fit<\/dt>/u);
  assert.match(row, /<span class="score-value latin">1<\/span>/u);
  assert.doesNotMatch(row, /<script/u);
  assert.ok(!(await flat(scoreRow("Fit", 1, null))).includes("score-why"));
  assert.match(
    await renderToString(scoreRow("Fit", 1, "Uses `claude <x>` daily")),
    /<span class="score-why">Uses <code>claude &lt;x&gt;<\/code> daily<\/span>/u,
  );
  assert.equal(
    await flat(scoreBand("重要度", "1 / 5", "掲載の目安は 3 以上")),
    `<p class="score-band"><span class="score-band-label">重要度</span><span class="score-band-value latin">1 / 5</span><span class="score-band-bar">掲載の目安は 3 以上</span></p>`,
  );
});
