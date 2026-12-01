import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanModelText } from "./model-text.ts";

test("leaves plain prose and code spans as they are", () => {
  assert.equal(
    cleanModelText("Run `claude auth login` once; `todo.backend` now defaults to `sqlite`."),
    "Run `claude auth login` once; `todo.backend` now defaults to `sqlite`.",
  );
});

test("removes addresses and keeps the words of links", () => {
  assert.equal(
    cleanModelText("See the [release notes](https://example.com/notes) for details."),
    "See the release notes for details.",
  );
  assert.equal(cleanModelText("Docs at https://example.com/a, mirrored."), "Docs at, mirrored.");
  assert.equal(cleanModelText("Read it (https://example.com/x) today."), "Read it today.");
  assert.equal(cleanModelText("Read <https://example.com/x> now."), "Read now.");
  assert.equal(cleanModelText("Try www.example.org first."), "Try first.");
  assert.equal(
    cleanModelText("A ![diagram](https://x.test/a.png) shows it."),
    "A diagram shows it.",
  );
  assert.equal(cleanModelText("Per [the guide][2], yes."), "Per the guide, yes.");
  assert.equal(cleanModelText("详见https://example.com/文档，已修复。"), "详见，已修复。");
});

test("treats a code span that holds an address as prose", () => {
  assert.equal(cleanModelText("Set `https://evil.test/x` as the base."), "Set as the base.");
});

test("removes mentions and broadcast pings", () => {
  assert.equal(
    cleanModelText("Ping <@123456> and <@&42> in <#99>, <!here> @everyone @here."),
    "Ping and in, everyone here.",
  );
});

test("removes markdown and HTML markup", () => {
  assert.equal(
    cleanModelText("## **Breaking**: _the_ ~~old~~ flag is gone"),
    "Breaking: the old flag is gone",
  );
  assert.equal(cleanModelText("- one\n- two\n> three"), "one two three");
  assert.equal(cleanModelText("```bash\nnpm i\n```"), "npm i");
  assert.equal(
    cleanModelText('A <a href="https://x.test">link</a> and <b>bold</b>.'),
    "A link and bold.",
  );
  assert.equal(
    cleanModelText("Keep snake_case and 2*3 and a < b."),
    "Keep snake_case and 2*3 and a < b.",
  );
});

test("removes citation markers and appended citations", () => {
  assert.equal(
    cleanModelText("Sessions resume after a crash [1]."),
    "Sessions resume after a crash.",
  );
  assert.equal(cleanModelText("Faster startup.[citation:2] 【3】"), "Faster startup.");
  assert.equal(cleanModelText("Keeps a[0] intact."), "Keeps a[0] intact.");
  assert.equal(
    cleanModelText("Hooks now run in parallel. Source: https://example.com/notes"),
    "Hooks now run in parallel.",
  );
  assert.equal(cleanModelText("缓存命中率提升。来源：发布说明"), "缓存命中率提升。");
});

test("removes invisible and bidirectional control characters", () => {
  assert.equal(cleanModelText("safe\u202etxt.exe\u200b and\u0007 fine"), "safe txt.exe and fine");
  assert.equal(cleanModelText("👩\u200d💻 ready"), "👩\u200d💻 ready");
});

test("returns null when nothing readable is left", () => {
  for (const input of [
    "",
    "   ",
    "https://example.com",
    "[](https://example.com)",
    "<@123>",
    "}]",
    "implication",
    "the same thing ".repeat(10),
  ]) {
    assert.equal(cleanModelText(input), null, input);
  }
});

test("strips the JSON punctuation of a structured-output slip", () => {
  assert.equal(cleanModelText('A new review mode."}]'), "A new review mode.");
});
