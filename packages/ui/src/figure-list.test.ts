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
          icon: null,
          time: { iso: "2026-12-01T00:00:00.000Z", text: "2 hours ago", title: "Dec 1" },
          href: null,
        },
        { figure: "0.52", label: "Codex", icon: null, time: null, href: null },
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

test("a row with somewhere to go links its icon, label and full version together", async () => {
  const markup = await renderToString(
    figureList(
      [
        {
          figure: "1.4.286",
          label: "Tool",
          icon: "/assets/icons/pi.png",
          time: null,
          href: "/e/abc",
        },
      ],
      "1",
    ),
  );
  assert.match(
    markup,
    /<a class="figure-row" href="\/e\/abc">[^]*?<img\s+src="\/assets\/icons\/pi.png\?v=20261211c"\s+alt=""[^]*?<span class="figure-label">Tool<\/span>[^]*?<span class="figure">1\.4\.286<\/span>\s*<\/a>/u,
  );
  assert.doesNotMatch(markup, /figure-arrow/u);
  assert.equal(markup.match(/<a /gu)?.length, 1);
});

test("a row's note sits inside the row, escaped, and only when given", async () => {
  const markup = await renderToString(
    figureList(
      [
        {
          figure: "1.4.312",
          label: "Orca",
          icon: null,
          time: null,
          href: "/e/abc",
          note: "<b>opens 1.4.311</b>",
        },
        { figure: "1.0", label: "Tool", icon: null, time: null, href: null },
      ],
      "2",
    ),
  );
  assert.match(
    markup,
    /<a class="figure-row" href="\/e\/abc">[^]*?<span class="figure-note">&lt;b&gt;opens 1\.4\.311&lt;\/b&gt;<\/span><\/a>/u,
  );
  assert.equal(markup.match(/figure-note/gu)?.length, 1);
});
