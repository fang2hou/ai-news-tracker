import assert from "node:assert/strict";
import { test } from "node:test";

import { pulseSchema } from "@tracker/engine";

import {
  LINE_POINTS,
  LINE_SLOT_MS,
  LINE_SPAN_MS,
  boardSchema,
  extendLine,
  lastHeat,
  publishedRowSchema,
  pulseOf,
  trackRowSchema,
} from "./state.ts";
import type { LinePoint } from "./state.ts";

const MINUTE = 60_000;
const SLOT = Date.UTC(2026, 10, 30, 9, 0);

test("the display history keeps one point a 15-minute slot, the latest in it", () => {
  let line: LinePoint[] = [];
  for (const [minute, heat] of [
    [0, 10],
    [5, 12],
    [10, 15],
    [15, 20],
    [29, 25],
    [31, 30],
  ] as const) {
    line = extendLine(line, [SLOT + minute * MINUTE, heat, heat * 10]);
  }
  assert.deepEqual(line, [
    [SLOT + 10 * MINUTE, 15, 150],
    [SLOT + 29 * MINUTE, 25, 250],
    [SLOT + 31 * MINUTE, 30, 300],
  ]);
  assert.equal(lastHeat({ line }), 30);
  assert.equal(lastHeat({ line: [] }), 0);
});

test("the display history keeps at most 48 hours and 192 points, however long it runs", () => {
  assert.equal(LINE_SLOT_MS, 15 * MINUTE);
  assert.equal(LINE_SPAN_MS, 48 * 60 * MINUTE);
  assert.equal(LINE_POINTS, 192);
  let line: LinePoint[] = [];
  const every = 5 * MINUTE;
  for (let at = SLOT; at <= SLOT + 72 * 60 * MINUTE; at += every) {
    line = extendLine(line, [at, 50, 100]);
    assert.ok(line.length <= LINE_POINTS);
  }
  const newest = line.at(-1)?.[0] ?? 0;
  assert.equal(newest, SLOT + 72 * 60 * MINUTE);
  assert.ok(line.every(([at]) => at > newest - LINE_SPAN_MS));
  assert.equal(line.length, LINE_POINTS);
  // At most 192 points of [epoch ms, heat to one decimal, points]: about 6 KiB of JSON.
  assert.ok(JSON.stringify(line.map(([at]) => [at, 99.9, 9999])).length < 6 * 1024);
});

test("a point older than the newest in the history drops the newer ones, so the history stays in order", () => {
  const line: LinePoint[] = [
    [SLOT, 10, 1],
    [SLOT + 20 * MINUTE, 20, 2],
  ];
  assert.deepEqual(extendLine(line, [SLOT + 16 * MINUTE, 15, 3]), [
    [SLOT, 10, 1],
    [SLOT + 16 * MINUTE, 15, 3],
  ]);
});

test("a pulse picks at most 48 heats evenly from a display history, keeping both ends", () => {
  assert.equal(pulseOf([]), null);
  assert.deepEqual(pulseOf([[SLOT, 40, 1]]), { values: [40], at: SLOT });
  const short: LinePoint[] = [
    [SLOT, 10, 1],
    [SLOT + 15 * MINUTE, 20.5, 2],
  ];
  assert.deepEqual(pulseOf(short), { values: [10, 20.5], at: SLOT + 15 * MINUTE });

  const full: LinePoint[] = Array.from({ length: LINE_POINTS }, (_, i) => [
    SLOT + i * LINE_SLOT_MS,
    i % 101,
    i,
  ]);
  const pulse = pulseOf(full);
  assert.ok(pulse !== null);
  assert.equal(pulse.values.length, 48);
  assert.equal(pulse.values[0], 0);
  assert.equal(pulse.values.at(-1), (LINE_POINTS - 1) % 101);
  assert.equal(pulse.at, SLOT + (LINE_POINTS - 1) * LINE_SLOT_MS);
  assert.ok(pulseSchema.safeParse(pulse).success);
});

test("rows and boards stored before the left time read it as null, and keep one when stored", () => {
  const story = {
    id: 1,
    title: "Story 1",
    url: null,
    publishedAt: SLOT,
    samples: [],
    verdict: null,
    line: [],
  };
  assert.equal(trackRowSchema.parse({ ...story, belowBoard: false }).leftAt, null);
  assert.equal(publishedRowSchema.parse({ ...story, proposedAt: SLOT }).leftAt, null);
  assert.equal(publishedRowSchema.parse({ ...story, proposedAt: SLOT, leftAt: SLOT }).leftAt, SLOT);
  const left = {
    id: 1,
    title: "Story 1",
    url: null,
    discussionUrl: "https://news.ycombinator.com/item?id=1",
    points: 1,
    comments: 0,
    heat: 0,
    level: null,
    line: [],
    proposedAt: SLOT,
  };
  assert.equal(boardSchema.parse({ at: SLOT, stories: [], left: [left] }).left[0]?.leftAt, null);
});
