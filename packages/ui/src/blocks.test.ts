import assert from "node:assert/strict";
import { test } from "node:test";

import type { Block } from "@tracker/engine";

import { renderBlock } from "./blocks.ts";
import type { BlockCopy } from "./blocks.ts";
import { renderToString } from "./html.ts";

const copy: BlockCopy = { points: "Key points", discussion: "Discussion", quote: "Quote" };
const HOSTILE = `<script>alert("x")</script><img src=x onerror='y'>&`;

const render = (block: Block): Promise<string> => renderToString(renderBlock(block, copy));

test("points render their title, labels, texts and notes in order", async () => {
  const out = await render({
    kind: "points",
    title: "What changed",
    items: [{ label: "New", text: "First point", note: "A note" }, { text: "Second point" }],
  });
  assert.match(out, /<h2>What changed<\/h2>/u);
  assert.match(out, /point-label">New<\/span>/u);
  assert.match(out, /<p class="point-note">A note<\/p>/u);
  assert.match(out, /<ul class="points points-labelled">/u);
  // An item without a label keeps the empty label column, so the texts line up.
  assert.match(out, /<span class="point-label"><\/span>/u);
  assert.ok(out.indexOf("First point") < out.indexOf("Second point"));
  assert.equal(out.match(/<li>/gu)?.length, 2);
});

test("a strong item's label is set dark and the others stay light", async () => {
  const out = await render({
    kind: "points",
    items: [
      { label: "Breaking", text: "Old flag removed", strong: true },
      { label: "New", text: "New flag", strong: false },
      { label: "Fixed", text: "A stall" },
      { text: "Unlabelled but strong", strong: true },
    ],
  });
  assert.match(out, /<span class="point-label point-label-strong">Breaking<\/span>/u);
  assert.match(out, /<span class="point-label">New<\/span>/u);
  assert.match(out, /<span class="point-label">Fixed<\/span>/u);
  // Strong with no label keeps the empty column, still hidden by `:empty`.
  assert.match(out, /<span class="point-label point-label-strong"><\/span>/u);
  assert.equal(out.match(/point-label-strong/gu)?.length, 2);
});

test("points without a title fall back to the locale heading", async () => {
  const out = await render({ kind: "points", items: [{ text: "Only" }] });
  assert.match(out, /<h2>Key points<\/h2>/u);
  assert.doesNotMatch(out, /point-label|point-note/u);
  assert.match(out, /<ul class="points">/u);
});

test("a discussion renders its summary and each stance with its quote", async () => {
  const out = await render({
    kind: "discussion",
    summary: "People disagree.",
    stances: [
      { label: "For", text: "It helps.", quote: "Ship it" },
      { label: "Against", text: "It hurts." },
    ],
  });
  assert.match(out, /<h2>Discussion<\/h2>/u);
  assert.match(out, /<p class="discussion-summary">People disagree\.<\/p>/u);
  assert.match(out, /<p class="stance-label">For<\/p>/u);
  assert.match(out, /<blockquote class="stance-quote"><p>Ship it<\/p><\/blockquote>/u);
  assert.equal(out.match(/<blockquote/gu)?.length, 1);
});

test("a discussion with no stances renders no empty list", async () => {
  const out = await render({ kind: "discussion", summary: "Quiet.", stances: [] });
  assert.doesNotMatch(out, /<ul/u);
});

test("a quote renders its text and source as plain text", async () => {
  const out = await render({ kind: "quote", text: "Words.", source: "Someone" });
  assert.match(out, /<blockquote><p>Words\.<\/p><\/blockquote>/u);
  assert.match(out, /<figcaption>Someone<\/figcaption>/u);
  assert.doesNotMatch(await render({ kind: "quote", text: "Words." }), /figcaption/u);
});

test("every text field of every block kind is escaped", async () => {
  const blocks: Block[] = [
    {
      kind: "points",
      title: HOSTILE,
      items: [{ text: HOSTILE, note: HOSTILE, label: HOSTILE }],
    },
    {
      kind: "discussion",
      summary: HOSTILE,
      stances: [{ label: HOSTILE, text: HOSTILE, quote: HOSTILE }],
    },
    { kind: "quote", text: HOSTILE, source: HOSTILE },
  ];
  for (const block of blocks) {
    const out = await render(block);
    assert.doesNotMatch(out, /<script|<img|onerror='/u);
    assert.match(out, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/u);
    assert.match(out, /&#39;y&#39;&gt;&amp;/u);
  }
});

test("every prose field of a block sets its code spans in code elements", async () => {
  const points = await render({
    kind: "points",
    items: [{ text: "Run `a --b`", note: "Set `c.d`" }],
  });
  assert.match(points, /<p class="point-text">Run <code>a --b<\/code><\/p>/u);
  assert.match(points, /<p class="point-note">Set <code>c\.d<\/code><\/p>/u);
  const discussion = await render({
    kind: "discussion",
    summary: "Split on `x`",
    stances: [{ label: "For `y`", text: "Use `z`", quote: "Try `q`" }],
  });
  assert.match(discussion, /<p class="discussion-summary">Split on <code>x<\/code><\/p>/u);
  assert.match(discussion, /<p class="stance-text">Use <code>z<\/code><\/p>/u);
  assert.match(discussion, /<blockquote class="stance-quote"><p>Try <code>q<\/code><\/p>/u);
  // A label is a name in the reader's words, not prose.
  assert.match(discussion, /<p class="stance-label">For `y`<\/p>/u);
  const quote = await render({ kind: "quote", text: "Press `Tab` to complete", source: "A `log`" });
  assert.match(quote, /<blockquote><p>Press <code>Tab<\/code> to complete<\/p>/u);
  assert.match(quote, /<figcaption>A `log`<\/figcaption>/u);
});

test("hostile text inside a code span is escaped", async () => {
  const out = await render({
    kind: "points",
    items: [{ text: `\`${HOSTILE}\``, note: `\`</code>${HOSTILE}\`` }],
  });
  assert.doesNotMatch(out, /<script|<img/u);
  assert.match(out, /<code>&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/u);
  assert.match(out, /<code>&lt;\/code&gt;&lt;script&gt;/u);
});

test("a stray backtick after a span in a block stays literal", async () => {
  const out = await render({ kind: "points", items: [{ text: "Use `fine` or don`t" }] });
  assert.match(out, /Use <code>fine<\/code> or don`t/u);
});
