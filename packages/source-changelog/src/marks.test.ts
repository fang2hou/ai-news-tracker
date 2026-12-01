import assert from "node:assert/strict";
import { test } from "node:test";

import { diffSurface } from "./marks.ts";
import type { Release } from "./parsers/index.ts";

const release = (marker: string, version: string | null = null): Release => ({
  marker,
  label: marker,
  surface: null,
  version,
  publishedAt: Date.UTC(2026, 10, 30),
  notes: marker,
});
const options = { now: Date.UTC(2026, 11, 1, 9), windowDays: 14 };
const markers = (releases: readonly Release[]) => releases.map((one) => one.marker);

test("position: releases above the marked one are new, oldest first", () => {
  const page = [release("c"), release("b"), release("a")];
  const diff = diffSurface("position", page, { kind: "position", marker: "a" }, options);
  assert.deepEqual(markers(diff.fresh), ["b", "c"]);
  assert.deepEqual(markers(diff.known), ["a"]);
  assert.equal(diff.atMark?.marker, "a");
  assert.deepEqual(diff.next, { kind: "position", marker: "c" });
});

test("position: when the marked release left the page, only the newest is offered", () => {
  const diff = diffSurface(
    "position",
    [release("c"), release("b")],
    {
      kind: "position",
      marker: "gone",
    },
    options,
  );
  assert.deepEqual(markers(diff.fresh), ["c"]);
});

test("version: prereleases and unversioned releases never move the mark", () => {
  const page = [release("3.0.0-rc.1", "3.0.0-rc.1"), release("Notes"), release("2.1.0", "2.1.0")];
  const diff = diffSurface("version", page, { kind: "version", version: "2.0.9" }, options);
  assert.deepEqual(markers(diff.fresh), ["2.1.0"]);
  assert.deepEqual(diff.next, { kind: "version", version: "2.1.0" });
  assert.deepEqual(
    diffSurface("version", page, { kind: "version", version: "2.10.0" }, options).next,
    { kind: "version", version: "2.10.0" },
    "2.10.0 is above 2.1.0",
  );
});

test("a mark of another ordering is a cold start", () => {
  const diff = diffSurface(
    "version",
    [release("1.2.0", "1.2.0"), release("1.1.0", "1.1.0")],
    {
      kind: "position",
      marker: "1.1.0",
    },
    options,
  );
  assert.deepEqual(markers(diff.fresh), ["1.2.0"]);
  assert.deepEqual(diff.known, []);
});
