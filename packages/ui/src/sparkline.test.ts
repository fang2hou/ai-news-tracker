import assert from "node:assert/strict";
import { test } from "node:test";

import { renderToString } from "./html.ts";
import { sparkline, sparklineLabel, trendOf } from "./sparkline.ts";
import type { SparklineProps, SparklineText } from "./sparkline.ts";

const TEXT: SparklineText = {
  rising: "Rising from {first} to {latest}",
  steady: "Steady, {first} to {latest}",
  falling: "Falling from {first} to {latest}",
  single: "Only {latest}",
  empty: "No history",
};

const render = (props: Partial<SparklineProps> & Pick<SparklineProps, "values">) =>
  renderToString(sparkline({ text: TEXT, width: 100, height: 24, ...props }));

const points = (markup: string): string | undefined => /points="([^"]*)"/u.exec(markup)?.[1];
const dot = (markup: string): string | undefined =>
  /<circle\s+cx="([^"]*)"\s+cy="([^"]*)"/u.exec(markup)?.slice(1, 3).join(",");

test("a rising series draws a line up to a dot on its latest value, named by its trend", async () => {
  const out = await render({ values: [10, 20, 40] });
  assert.match(out, /<svg\s+viewBox="0 0 100 24"\s+width="100"\s+height="24"\s+role="img"/u);
  assert.match(out, /aria-label="Rising from 10 to 40"/u);
  assert.match(out, /<title>Rising from 10 to 40<\/title>/u);
  assert.equal(points(out), "2,22 50,15.3 98,2");
  assert.equal(dot(out), "98,2");
  assert.doesNotMatch(out, /<script|style=/u);
});

test("a flat series draws a level line through the middle and reads as steady", async () => {
  const out = await render({ values: [30, 30, 30] });
  assert.equal(points(out), "2,12 50,12 98,12");
  assert.match(out, /aria-label="Steady, 30 to 30"/u);
  assert.equal(
    sparklineLabel({ values: [30, 32], text: TEXT, steadyWithin: 2 }),
    "Steady, 30 to 32",
  );
  assert.equal(trendOf(30, 32.5, 2), "rising");
});

test("a falling series ends low, with its values written by the caller's format", async () => {
  const out = await render({ values: [80.4, 61.2, 12.6], format: (value) => value.toFixed(0) });
  assert.match(out, /aria-label="Falling from 80 to 13"/u);
  assert.equal(dot(out), "98,22");
});

test("a single value is a dot at the right edge with no line; an empty series is its sentence alone", async () => {
  const single = await render({ values: [42] });
  assert.equal(points(single), undefined);
  assert.equal(dot(single), "98,12");
  assert.match(single, /aria-label="Only 42"/u);
  const empty = await render({ values: [] });
  assert.equal(empty, '<span class="sparkline sparkline-empty">No history</span>');
});

test("a fixed scale places every row on the same axis and clamps values outside it", async () => {
  const scale = { min: 0, max: 100 };
  const low = await render({ values: [0, 50], scale });
  const high = await render({ values: [50, 150], scale });
  assert.equal(points(low), "2,22 98,12");
  assert.equal(points(high), "2,12 98,2");
  // An unusable scale falls back to the series' own range.
  const own = await render({ values: [0, 50], scale: { min: 5, max: 5 } });
  assert.equal(points(own), "2,22 98,2");
});

test("hostile values cannot break the markup: text is escaped and numbers that are not finite are left out", async () => {
  const hostile = `"><script>alert(1)</script>{first}`;
  const out = await renderToString(
    sparkline({
      values: [Number.NaN, 1, Number.POSITIVE_INFINITY, 3, Number.NEGATIVE_INFINITY],
      text: { ...TEXT, rising: hostile },
      format: () => `"><img src=x onerror=alert(2)>`,
      width: Number.NaN,
      height: -5,
    }),
  );
  assert.doesNotMatch(out, /<script|<img|onerror="/u);
  assert.match(out, /&quot;&gt;&lt;script&gt;/u);
  assert.match(out, /viewBox="0 0 96 5"/u);
  assert.equal(points(out)?.split(" ").length, 2);
  for (const value of (points(out) ?? "").split(/[ ,]/u)) assert.ok(Number.isFinite(Number(value)));
  const empty = await renderToString(
    sparkline({ values: [Number.NaN], text: { ...TEXT, empty: "<b>none</b>" } }),
  );
  assert.equal(empty, '<span class="sparkline sparkline-empty">&lt;b&gt;none&lt;/b&gt;</span>');
});

test("a fitted line stretches with its box while its stroke and end dot keep their size, on the line's last point", async () => {
  const out = await render({ values: [10, 40, 25], fit: true });
  assert.match(out, /^<span class="sparkline sparkline-normal sparkline-fit"/u);
  assert.match(out, /preserveAspectRatio="none"/u);
  assert.match(out, /<polyline[^>]*vector-effect="non-scaling-stroke"/u);
  assert.doesNotMatch(out, /<circle/u);
  const last = /points="([^"]*)"/u.exec(out)?.[1]?.split(" ").at(-1)?.replace(",", " ");
  assert.ok(last !== undefined);
  assert.match(
    out,
    new RegExp(
      `<path\\s+d="M${last}h0"\\s+class="spark-end"[^>]*stroke-width="8"\\s+stroke-linecap="round"\\s+vector-effect="non-scaling-stroke"`,
      "u",
    ),
  );
  const plain = await render({ values: [10, 40, 25] });
  assert.match(plain, /<circle/u);
  assert.doesNotMatch(plain, /sparkline-fit|preserveAspectRatio|vector-effect/u);
});
