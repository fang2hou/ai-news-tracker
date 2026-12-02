import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineRelease } from "./offline.ts";
import { releasePrompt, responseSchema } from "./prompt.ts";

const prompt = JSON.parse(
  releasePrompt({
    product: "Tool",
    title: "Tool 2.0",
    surface: null,
    version: "2.0",
    notes:
      "- Added a much faster [search](https://x.example) mode\n- Fixed the crash on start\n- short",
  }),
) as unknown;

test("the offline release answer fits the response schema in every locale", () => {
  for (const locale of ["zh-CN", "ja", "en"] as const) {
    const offline = offlineRelease(prompt, locale);
    assert.equal(offline?.title, "Tool 2.0");
    const answer = responseSchema.parse(offline?.answer);
    assert.deepEqual(
      answer.points.map((point) => point.text),
      ["Added a much faster search mode", "Fixed the crash on start"],
    );
  }
});

function summary(locale: "zh-CN" | "ja" | "en") {
  return responseSchema.parse(offlineRelease(prompt, locale)?.answer).summary;
}

test("the offline release answer writes in the locale", () => {
  assert.equal(summary("zh-CN"), "离线示例：Tool 2.0 的要点摘自原文。");
  assert.match(summary("ja"), /^オフライン例：/u);
  assert.match(summary("en"), /^Offline sample: /u);
  assert.doesNotMatch(summary("en"), /\p{Script=Han}/u);
});

test("a prompt that is not a release has no offline answer", () => {
  assert.equal(offlineRelease({ stories: [] }, "en"), null);
});
