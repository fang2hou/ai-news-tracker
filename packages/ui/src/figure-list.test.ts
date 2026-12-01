import assert from "node:assert/strict";
import { test } from "node:test";

import { figureList } from "./figure-list.ts";
import { renderToString } from "./html.ts";

test("figureList shows each figure with its label and time, escaped", async () => {
  const markup = await renderToString(
    figureList([
      {
        figure: "2.4.0",
        label: `"><script>alert(1)</script>`,
        time: { iso: "2026-12-01T00:00:00.000Z", text: "2 hours ago", title: "Dec 1" },
      },
      { figure: "0.52", label: "Codex", time: null },
    ]),
  );
  assert.ok(markup.includes(`<span class="figure">2.4.0</span>`));
  assert.ok(markup.includes("&quot;&gt;&lt;script&gt;"));
  assert.ok(!markup.includes("<script>"));
  assert.ok(markup.includes(`<time datetime="2026-12-01T00:00:00.000Z" title="Dec 1">`));
  assert.equal(markup.match(/<li>/gu)?.length, 2);
  assert.equal(markup.match(/<time/gu)?.length, 1);
});
