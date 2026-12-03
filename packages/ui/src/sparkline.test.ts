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

const rule = (markup: string): string | undefined =>
  /<line\s+class="spark-threshold"[^>]*y1="([^"]*)"/u.exec(markup)?.[1];
const halves = (markup: string) =>
  [...markup.matchAll(/<svg\s+class="(spark-over|spark-under)"[^>]*viewBox="([^"]*)"/gu)].map(
    (match) => `${match[1] ?? ""} ${match[2] ?? ""}`,
  );

test("without a threshold a line draws exactly as before", async () => {
  for (const values of [[10, 20, 40], [30], []]) {
    assert.equal(await render({ values }), await render({ values, threshold: undefined }));
    assert.equal(
      await render({ values, fit: true }),
      await render({ values, fit: true, threshold: Number.NaN }),
    );
  }
});

test("a threshold within the range is a faint dashed rule, and the line splits exactly there", async () => {
  const out = await render({ values: [20, 80, 40], scale: { min: 0, max: 100 }, threshold: 60 });
  // y = 2 + (1 - 0.6) * 20
  assert.equal(rule(out), "10");
  assert.match(out, /stroke-dasharray="2 3"/u);
  assert.deepEqual(halves(out), ["spark-over -6 -6 112 16", "spark-under -6 10 112 20"]);
  const lines = [...out.matchAll(/<polyline[^>]*points="([^"]*)"/gu)].map((match) => match[1]);
  assert.equal(
    lines.length,
    2,
    "one copy of the line per side, so it changes colour where it crosses",
  );
  assert.equal(lines[0], lines[1]);
  assert.equal(lines[0], "2,18 50,6 98,14");
  assert.match(out, /<circle[^>]*class="spark-end spark-under"/u, "40 ends below 60");
  assert.doesNotMatch(out, /\sid="|url\(#/u, "nothing to collide when a page draws many lines");
});

test("a value on the threshold counts as reaching it, and so does the end dot", async () => {
  const out = await render({ values: [20, 60], scale: { min: 0, max: 100 }, threshold: 60 });
  assert.match(out, /<circle[^>]*class="spark-end"/u);
  assert.doesNotMatch(out, /spark-end spark-under/u);
});

test("a line wholly on one side keeps the rule within a fixed scale and is drawn whole", async () => {
  const above = await render({ values: [70, 90], scale: { min: 0, max: 100 }, threshold: 60 });
  assert.equal(rule(above), "10");
  assert.deepEqual(halves(above), []);
  assert.doesNotMatch(above, /spark-under/u);
  assert.match(above, /class="spark-end"/u);
  const below = await render({ values: [10, 30], scale: { min: 0, max: 100 }, threshold: 60 });
  assert.equal(rule(below), "10");
  assert.deepEqual(halves(below), []);
  assert.match(below, /<g class="spark-under"><polyline/u);
  assert.match(below, /class="spark-end spark-under"/u);
});

test("a line resting on the threshold keeps its tone throughout, on the rule", async () => {
  const out = await render({ values: [60, 60, 60], scale: { min: 0, max: 100 }, threshold: 60 });
  assert.equal(rule(out), "10");
  assert.deepEqual(halves(out), [], "nothing below it to turn grey");
  assert.doesNotMatch(out, /spark-under/u);
  assert.match(out, /points="2,10 50,10 98,10"/u);
});

test("on the series' own range a threshold outside it draws no rule, only the side's colour", async () => {
  const below = await render({ values: [10, 30, 20], threshold: 60 });
  assert.equal(rule(below), undefined);
  assert.deepEqual(halves(below), []);
  assert.match(below, /<g class="spark-under"><polyline/u);
  assert.match(below, /class="spark-end spark-under"/u);
  const above = await render({ values: [70, 90, 80], threshold: 60 });
  assert.equal(above, await render({ values: [70, 90, 80] }));
});

test("a single value or a fitted line still takes the rule, and an empty series stays a sentence", async () => {
  const one = await render({ values: [40], scale: { min: 0, max: 100 }, threshold: 60 });
  assert.equal(rule(one), "10");
  assert.doesNotMatch(one, /<polyline/u);
  assert.match(one, /class="spark-end spark-under"/u);
  const fitted = await render({
    values: [20, 80],
    scale: { min: 0, max: 100 },
    threshold: 60,
    fit: true,
  });
  assert.match(fitted, /<line\s+class="spark-threshold"[^>]*vector-effect="non-scaling-stroke"/u);
  assert.equal([...fitted.matchAll(/class="spark-line"/gu)].length, 2);
  assert.equal(await render({ values: [], threshold: 60 }), await render({ values: [] }));
});
