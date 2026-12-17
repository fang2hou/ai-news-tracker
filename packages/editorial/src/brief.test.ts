import assert from "node:assert/strict";
import { test } from "node:test";

import { BRIEF, LANGUAGE_NAMES, hardLimit, outputLanguage } from "./brief.ts";
import { PLAIN_PROSE } from "./prose.ts";

test("a list of required steps or flags is never cut to the items that matter", () => {
  const cut = BRIEF.find((line) => line.includes("name only the one or two"));
  assert.ok(cut !== undefined);
  assert.ok(cut.includes("optional or exhaustive list"));
  assert.ok(cut.includes("must take or set is never such a list: state every one"));
});

test("an English reading is not asked to translate English", () => {
  const english = outputLanguage(LANGUAGE_NAMES.en);
  assert.ok(!english.includes("rewrite"));
  assert.ok(
    outputLanguage(LANGUAGE_NAMES.ja).includes("rewrite any other English phrase in Japanese"),
  );
  assert.ok(outputLanguage(LANGUAGE_NAMES["zh-CN"]).includes("API, CLI, HTTP, MCP, SDK and Git"));
  const translate = PLAIN_PROSE.find((line) => line.includes("translate descriptive English"));
  assert.ok(translate !== undefined);
  assert.ok(translate.startsWith("Keep exact identifiers"));
  assert.ok(translate.includes("When the output language is not English"));
});

test("a hard limit names its number of characters", () => {
  assert.match(hardLimit(180), /^never more than 180 characters,/u);
});
