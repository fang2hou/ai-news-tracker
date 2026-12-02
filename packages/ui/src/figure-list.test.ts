import assert from "node:assert/strict";
import { test } from "node:test";

import { figureList } from "./figure-list.ts";
import { renderToString } from "./html.ts";

test("figureList shows each figure with its label and time, escaped, and the count", async () => {
  const markup = await renderToString(
    figureList(
      [
        {
          figure: "2.4.0",
          label: `"><script>alert(1)</script>`,
          time: { iso: "2026-12-01T00:00:00.000Z", text: "2 hours ago", title: "Dec 1" },
          href: null,
        },
        { figure: "0.52", label: "Codex", time: null, href: null },
      ],
      "2 tools",
    ),
  );
  assert.ok(markup.includes(`<span class="figure">2.4.0</span>`));
  assert.ok(markup.includes("&quot;&gt;&lt;script&gt;"));
  assert.ok(!markup.includes("<script>"));
  assert.ok(markup.includes(`<time datetime="2026-12-01T00:00:00.000Z" title="Dec 1">`));
  assert.equal(markup.match(/<li>/gu)?.length, 2);
  assert.equal(markup.match(/<time/gu)?.length, 1);
  assert.match(markup, /<p class="figure-count">2 tools<\/p>/u);
  assert.match(markup, /<ul class="figure-list" data-edges>/u);
  assert.doesNotMatch(markup, /<a |figure-arrow/u);
});

test("a row with somewhere to go is one link, with the arrow hidden from assistive technology", async () => {
  const markup = await renderToString(
    figureList([{ figure: "1.9", label: "Tool", time: null, href: "/e/abc" }], "1"),
  );
  assert.match(
    markup,
    /<a class="figure-row" href="\/e\/abc"\s*><span class="figure">1\.9<\/span>/u,
  );
  assert.match(markup, /<span class="figure-arrow"><svg\s+class="icon icon-chevron-right"/u);
  assert.match(markup, /aria-hidden="true"/u);
  assert.equal(markup.match(/<a /gu)?.length, 1);
});
