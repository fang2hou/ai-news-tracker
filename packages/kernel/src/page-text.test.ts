import assert from "node:assert/strict";
import { test } from "node:test";

import { htmlToText, pageText } from "./page-text.ts";

test("HTML becomes paragraphs of plain text with entities decoded and markup gone", () => {
  assert.equal(
    htmlToText('One &amp; <b>two</b><p>Three&#x27;s <a href="https://x.example">link</a><br>four'),
    "One & two\n\nThree's link\nfour",
  );
  assert.equal(
    htmlToText("<pre><code>  a = 1\n  b = 2\n</code></pre>after"),
    "  a = 1\n  b = 2\n\nafter",
  );
  assert.equal(htmlToText("<script>alert(1)</script><nav>menu</nav>body"), "body");
  assert.equal(htmlToText("&#0; &#xD800; &bogus;"), "\u{fffd} \u{fffd} &bogus;");
});

test("a page's text is its article, else its main or body, and its title", () => {
  const html = `<html><head><title>A &amp; B</title><style>p{}</style></head><body>
    <header>Site</header><nav>Menu</nav><article><h1>Heading</h1><p>First paragraph.</p></article>
    <footer>Footer</footer></body></html>`;
  assert.deepEqual(pageText(html), { title: "A & B", text: "Heading\n\nFirst paragraph." });
  assert.deepEqual(pageText("<body><main><p>Main text</p></main><p>Other</p></body>"), {
    title: null,
    text: "Main text",
  });
  assert.deepEqual(pageText("<body><p>Body only</p></body>"), { title: null, text: "Body only" });
});

test("raw script and style text ends only at its own close tag, comment openers included", () => {
  assert.equal(htmlToText(`<p>a</p><script>x = "<!--";</script><p>b</p>`), "a\n\nb");
  assert.equal(htmlToText(`<p>a</p><style>/* <!-- </stylesheet> */</style><p>b</p>`), "a\n\nb");
  assert.equal(htmlToText(`<p>a</p><script>never closed`), "a");
});
