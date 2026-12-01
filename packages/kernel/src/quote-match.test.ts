import assert from "node:assert/strict";
import { test } from "node:test";

import { containsWords, normalizeForMatch, quoteAppearsIn } from "./quote-match.ts";

const notes = [
  "**Added**",
  "",
  "* Added REVIEW\\.md support to `/code-review`: local reviews now follow the root REVIEW\\.md",
  "* Fixed `--resume` dropping the last turn when the session was 2.5× the context window",
  "* `CLAUDE_CODE_DISABLE_X=1` stops the snake_case parser — no more double runs!",
  "* 修复了在长会话中\n丢失最后一条消息的问题",
].join("\n");

test("matches a quote whatever its formatting", () => {
  for (const quote of [
    "Added REVIEW.md support to /code-review",
    "added review.md support to `/code-review`",
    "Fixed --resume dropping the last turn",
    "“Fixed `--resume` dropping the last turn”",
    "CLAUDE_CODE_DISABLE_X=1 stops the snake_case parser - no more double runs",
    "修复了在长会话中丢失最后一条消息的问题",
  ]) {
    assert.equal(quoteAppearsIn(quote, notes), true, quote);
  }
});

test("rejects a quote whose words differ, are reordered, or are only part of a word", () => {
  for (const quote of [
    "Added REVIEW.md support to /review",
    "dropping the first turn",
    "support Added",
    "dd REVIEW",
    "5× the context",
    "",
    "   ",
    "**",
  ]) {
    assert.equal(quoteAppearsIn(quote, notes), false, quote);
  }
});

test("keeps a number whole and a negation attached", () => {
  assert.equal(containsWords(normalizeForMatch("version 3.20 ships"), "20"), false);
  assert.equal(containsWords(normalizeForMatch("set -20 offset"), "20"), false);
  assert.equal(normalizeForMatch("if !enabled"), "if !enabled");
  assert.equal(normalizeForMatch("a != b"), "a ≠ b");
});

test("does not let emphasis or a list marker decide a match", () => {
  assert.equal(
    normalizeForMatch("- **Note:** _private_ 2*3 snake_case"),
    "note private 2 * 3 snake _ case",
  );
  assert.equal(normalizeForMatch("これは**重要**です"), "これは重要です");
});
