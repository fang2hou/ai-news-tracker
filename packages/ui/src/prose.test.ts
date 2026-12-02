import assert from "node:assert/strict";
import { test } from "node:test";

import { html, renderToString } from "./html.ts";
import { codeRanges, prose, proseSlice, proseSpans, proseText } from "./prose.ts";

const render = (text: string): Promise<string> => renderToString(prose(text));

test("a balanced span becomes a code element and the rest stays text", async () => {
  assert.equal(
    await render("Run `claude auth login` now"),
    "Run <code>claude auth login</code> now",
  );
  assert.equal(await render("`/config` 新增窗口行"), "<code>/config</code> 新增窗口行");
});

test("several spans in one text each become code", async () => {
  assert.equal(
    await render("Use `-r` and `--resume` for `--conversation`."),
    "Use <code>-r</code> and <code>--resume</code> for <code>--conversation</code>.",
  );
  assert.deepEqual(proseSpans("`a``b`"), [{ text: "a``b", code: true }]);
});

test("text without a backtick is returned as one escaped piece", async () => {
  assert.equal(await render("Tom & Jerry <3"), "Tom &amp; Jerry &lt;3");
  assert.equal(await render(""), "");
});

test("markup is escaped inside a span and outside it", async () => {
  assert.equal(
    await render(`<script>x</script> \`<img src=x onerror="y">&'\` "q"`),
    "&lt;script&gt;x&lt;/script&gt; <code>&lt;img src=x onerror=&quot;y&quot;&gt;&amp;&#39;</code> &quot;q&quot;",
  );
  assert.equal(
    await render("`</code><script>alert(1)</script>`"),
    "<code>&lt;/code&gt;&lt;script&gt;alert(1)&lt;/script&gt;</code>",
  );
});

test("other markdown is not read", async () => {
  assert.equal(
    await render("**bold** [x](https://a.test) _it_"),
    "**bold** [x](https://a.test) _it_",
  );
});

test("an unmatched backtick stays literal", async () => {
  assert.equal(await render("it`s here"), "it`s here");
  assert.equal(await render("a ` b"), "a ` b");
  assert.equal(await render("`open"), "`open");
  assert.equal(
    await render("one `span` and a stray ` end"),
    "one <code>span</code> and a stray ` end",
  );
});

test("an empty or blank span makes no element", async () => {
  assert.equal(await render("a `` b"), "a `` b");
  assert.equal(await render("a ` ` b"), "a ` ` b");
  assert.equal(await render("a `   ` b"), "a `   ` b");
  assert.doesNotMatch(await render("`` ```` ` `"), /<code>/u);
});

test("a run of backticks is closed by a run of the same length", async () => {
  assert.equal(await render("``a`b``"), "<code>a`b</code>");
  assert.equal(await render("`` ` ``"), "<code>`</code>");
  assert.equal(await render("``a` b"), "``a` b");
  assert.equal(await render("```a``b```"), "<code>a``b</code>");
});

test("one space of padding is dropped, and no more", async () => {
  assert.equal(await render("` a `"), "<code>a</code>");
  assert.equal(await render("`  a  `"), "<code> a </code>");
  assert.equal(await render("` a`"), "<code> a</code>");
});

test("a span never crosses a line", async () => {
  assert.equal(await render("a `b\nc` d"), "a `b\nc` d");
  assert.equal(await render("`x`\n`y`"), "<code>x</code>\n<code>y</code>");
});

test("a span longer than 200 characters stays literal", async () => {
  const long = "x".repeat(201);
  assert.equal(await render(`\`${long}\``), `\`${long}\``);
  const fits = "x".repeat(200);
  assert.equal(await render(`\`${fits}\``), `<code>${fits}</code>`);
});

test("backticks pair from the left, so a stray one before a span takes the span's opener", async () => {
  assert.equal(await render("a ` b `c` d"), "a <code>b</code>c` d");
  assert.equal(await render("`c` then a ` stray"), "<code>c</code> then a ` stray");
});

test("spans carry the text for plain places", () => {
  assert.deepEqual(proseSpans("Press `Tab` to go"), [
    { text: "Press ", code: false },
    { text: "Tab", code: true },
    { text: " to go", code: false },
  ]);
  assert.deepEqual(proseSpans(""), []);
});

test("plain text drops the backticks of a span and keeps a stray one", () => {
  assert.equal(proseText("Run `x --y` and don`t"), "Run x --y and don`t");
  assert.equal(proseText("no code"), "no code");
});

test("prose nests in markup as markup", async () => {
  assert.equal(await renderToString(html`<p>${prose("`a<b`")}</p>`), "<p><code>a&lt;b</code></p>");
});

test("a span never crosses any kind of line break", async () => {
  for (const separator of ["\r", "\r\n", "\u2028", "\u2029"]) {
    const text = `a \`b${separator}c\` d`;
    assert.equal(await render(text), text.replaceAll("&", "&amp;"), JSON.stringify(separator));
  }
});

test("the length limit counts characters, not UTF-16 code units", async () => {
  const fits = "😀".repeat(200);
  assert.equal(await render(`\`${fits}\``), `<code>${fits}</code>`);
  const long = "😀".repeat(201);
  assert.equal(await render(`\`${long}\``), `\`${long}\``);
  const cjk = "字".repeat(200);
  assert.equal(await render(`\`${cjk}\``), `<code>${cjk}</code>`);
});

test("the closing run of a blank span opens nothing", async () => {
  assert.equal(await render("`   ` x `y`"), "`   ` x <code>y</code>");
  assert.equal(await render("a ` ` b `c` d"), "a ` ` b <code>c</code> d");
  assert.equal(await render("`` `` x ``y``"), "`` `` x <code>y</code>");
  assert.equal(
    await render("`   ` then `y` and `z`"),
    "`   ` then <code>y</code> and <code>z</code>",
  );
});

test("a too long span uses up its closing run too", async () => {
  const long = "x".repeat(201);
  assert.equal(await render(`\`${long}\` then \`y\``), `\`${long}\` then <code>y</code>`);
});

test("code ranges give each span's place, backticks included", () => {
  assert.deepEqual(codeRanges("a `b` ``c`` `"), [
    { start: 2, end: 5, code: "b" },
    { start: 6, end: 11, code: "c" },
  ]);
  assert.deepEqual(codeRanges("no code ` here"), []);
});

test("a pair too long to be code still uses up its closing run, however long it is", async () => {
  for (const length of [201, 300, 401, 1000]) {
    const long = "x".repeat(length);
    assert.equal(
      await render(`\`${long}\` then \`y\``),
      `\`${long}\` then <code>y</code>`,
      String(length),
    );
  }
  const long = "字".repeat(450);
  assert.equal(await render(`\`${long}\` then`), `\`${long}\` then`);
});

test("a pair is found across the line, then judged", async () => {
  const filler = "x".repeat(500);
  assert.equal(await render(`\`a ${filler} b\` end \`c\``), `\`a ${filler} b\` end <code>c</code>`);
  assert.equal(await render(`\`a ${filler}\nb\` end`), `\`a ${filler}\nb\` end`);
});

test("a line of runs that pair with nothing is read without rescanning it", () => {
  const text = Array.from({ length: 400 }, (_, index) => `${"`".repeat(index + 1)} x `).join("");
  const started = performance.now();
  assert.deepEqual(codeRanges(text), []);
  assert.ok(performance.now() - started < 1000);
});

test("a slice of a text keeps the spans of the whole text", async () => {
  const text = "``a `x`. " + "b".repeat(210) + "``";
  assert.equal(await renderToString(proseSlice(text, 0, 8)), "``a `x`.");
  assert.equal(
    await renderToString(proseSlice("Use `a.b` here. More", 4, 15)),
    "<code>a.b</code> here.",
  );
  assert.equal(await renderToString(proseSlice("Use `a.b` here", 0, 6)), "Use `a");
});

test("a slice's bounds are clamped to the text, so a negative start keeps the prefix", async () => {
  const text = "Use `a` here";
  const whole = "Use <code>a</code> here";
  assert.equal(await renderToString(proseSlice(text, -1)), whole);
  assert.equal(await renderToString(proseSlice(text, -50, 500)), whole);
  assert.equal(await renderToString(proseSlice(text, 0, text.length + 10)), whole);
  assert.equal(await renderToString(proseSlice(text, -1, 5)), "Use `");
  assert.equal(await renderToString(proseSlice(text, 4, -3)), "");
  assert.equal(await renderToString(proseSlice(text, 9, 4)), "");
  assert.equal(await renderToString(proseSlice(text, 100)), "");
});

test("thousands of spans on one line are paired in linear time", async () => {
  const count = 200_000;
  const line = "`a` ".repeat(count);
  const started = performance.now();
  assert.equal(codeRanges(line).length, count);
  const mixed = "``b`` `c` ```d``` ` e ` ".repeat(count / 4);
  assert.equal(codeRanges(mixed).length, (count / 4) * 4);
  assert.ok((await renderToString(prose(line))).startsWith("<code>a</code> <code>a</code>"));
  // Scanning the rest of the line for each opener took seconds at this size.
  assert.ok(performance.now() - started < 1000, `${Math.round(performance.now() - started)} ms`);
});
