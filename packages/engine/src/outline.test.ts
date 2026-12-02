import assert from "node:assert/strict";
import { test } from "node:test";

import type { Block, Document } from "./document.ts";
import { OUTLINE_LIMITS, outline } from "./outline.ts";

function doc(blocks: Block[]): Document {
  return { headline: "H", summary: "S", blocks, links: { source: "https://example.com/a" } };
}

test("a changelog's points group by label, each under its own mark", () => {
  const result = outline(
    doc([
      {
        kind: "points",
        title: "What changes",
        items: [
          { text: "Flag removed", label: "Breaking", mark: "⚠️", strong: true },
          { text: "Tasks", label: "New", mark: "✨" },
          { text: "Hooks", label: "New", mark: "✨" },
          { text: "Stall", label: "Fixed", mark: "🔧" },
        ],
      },
    ]),
  );
  assert.deepEqual(result.groups, [
    { label: "Breaking", mark: "⚠️", points: [{ text: "Flag removed" }] },
    { label: "New", mark: "✨", points: [{ text: "Tasks" }, { text: "Hooks" }] },
  ]);
});

test("a label without a mark still heads a group, as plain text", () => {
  const result = outline(doc([{ kind: "points", items: [{ text: "x", label: "New" }] }]));
  assert.deepEqual(result.groups, [{ label: "New", points: [{ text: "x" }] }]);
});

test("unlabelled points sit under their block's title, or none when it has none", () => {
  assert.deepEqual(
    outline(doc([{ kind: "points", items: [{ text: "a" }, { text: "b" }] }])).groups,
    [{ points: [{ text: "a" }, { text: "b" }] }],
  );
  assert.deepEqual(
    outline(doc([{ kind: "points", title: "Key", items: [{ text: "a" }] }])).groups,
    [{ title: "Key", points: [{ text: "a" }] }],
  );
});

test("each note stays on its own point, at most two per card, strong points first", () => {
  const result = outline(
    doc([
      {
        kind: "points",
        items: [
          { text: "a", note: "na" },
          { text: "b", note: "nb" },
          { text: "c", note: "nc", strong: true },
        ],
      },
    ]),
  );
  assert.deepEqual(result.groups, [
    { points: [{ text: "a", note: "na" }, { text: "b" }, { text: "c", note: "nc" }] },
  ]);
  assert.equal(OUTLINE_LIMITS.notes, 2);
});

test("a card shows three points, or two beside a discussion, and never a quote", () => {
  const items = ["a", "b", "c", "d"].map((text) => ({ text }));
  const plain = outline(
    doc([
      { kind: "points", items },
      { kind: "quote", text: "q" },
    ]),
  );
  assert.deepEqual(plain.groups, [{ points: [{ text: "a" }, { text: "b" }, { text: "c" }] }]);
  assert.equal(plain.discussion, null);
  const discussed = outline(
    doc([
      { kind: "points", items },
      { kind: "discussion", summary: "Split views.", stances: [{ label: "For", text: "t" }] },
    ]),
  );
  assert.deepEqual(discussed.groups, [{ points: [{ text: "a" }, { text: "b" }] }]);
  assert.equal(discussed.discussion, "Split views.");
});

test("points from separate blocks never merge, and blank points and notes are skipped", () => {
  const result = outline(
    doc([
      {
        kind: "points",
        items: [
          { text: " ", note: "lost" },
          { text: "a", note: " " },
        ],
      },
      { kind: "points", items: [{ text: "b" }] },
    ]),
  );
  assert.deepEqual(result.groups, [{ points: [{ text: "a" }] }, { points: [{ text: "b" }] }]);
});
