import assert from "node:assert/strict";
import { test } from "node:test";

import { clipTokens } from "./clip.ts";

const chars = (text: string) => Array.from(text);
const cut = (text: string, limit: number) => {
  const tokens = chars(text);
  const { count, ellipsis } = clipTokens(tokens, limit);
  return `${tokens.slice(0, count).join("")}${ellipsis ? "…" : ""}`;
};

test("a text that fits is kept whole, with no ellipsis", () => {
  assert.equal(cut("short", 5), "short");
});

test("a cut backs off to the last space or clause mark, never ending on a dangling one", () => {
  assert.equal(cut("Hooks run in parallel now", 20), "Hooks run in…");
  assert.equal(cut("钩子并行运行，缓存共享，日志迁移", 13), "钩子并行运行，缓存共享…");
  assert.equal(cut("Hooks run, then more words follow", 14), "Hooks run…");
});

test("a cut that ends a sentence needs no ellipsis", () => {
  assert.equal(cut("钩子并行运行。缓存共享，日志迁移到新位置", 12), "钩子并行运行。");
  assert.equal(cut("It ships. Thenamuchlongertail", 16), "It ships.");
});

test("with no break in the second half of what fits, the cut is hard", () => {
  assert.equal(cut("a supercalifragilistic", 12), "a supercali…");
  assert.equal(cut("亚马逊发布开放权重模型", 6), "亚马逊发布…");
});

test("tokens stay whole and the measure decides their size", () => {
  const tokens = ["Run ", "`a.b`", " now"];
  assert.deepEqual(clipTokens(tokens, 8), { count: 1, ellipsis: true });
  assert.deepEqual(
    clipTokens(["🚀", "🚀", "🚀"], 2, (token) => Array.from(token).length),
    {
      count: 1,
      ellipsis: true,
    },
  );
});

test("a space right after the last token that fits is a clean break", () => {
  assert.equal(cut("Hooks run in parallel now", 22), "Hooks run in parallel…");
  assert.equal(cut("钩子并行运行 缓存共享", 8), "钩子并行运行…");
});

test("a cut that ends at an abbreviation's or an initial's period still gets an ellipsis", () => {
  assert.equal(cut("Asked for by Dr. Smith and the team", 18), "Asked for by Dr.…");
  assert.equal(cut("Written by John F. Kennedy in a memo", 19), "Written by John F.…");
  assert.equal(cut("Choose option B. Then restart it now", 17), "Choose option B.");
});
