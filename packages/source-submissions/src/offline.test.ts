import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineSubmission } from "./offline.ts";
import { deepPrompt, deepSchema } from "./prompt.ts";

const prompt = (title: string) =>
  JSON.parse(
    deepPrompt({ url: "https://example.com/p", title, text: "We measured it.", note: null }),
  ) as unknown;

test("the offline submission answer fits the response schema in every locale", () => {
  for (const locale of ["zh-CN", "ja", "en"] as const) {
    for (const title of ["Agents in CI", "My new keyboard"]) {
      const offline = offlineSubmission(prompt(title), locale);
      assert.equal(offline?.url, "https://example.com/p");
      deepSchema.parse(offline?.answer);
    }
  }
});

function read(title: string, locale: "zh-CN" | "ja" | "en") {
  return deepSchema.parse(offlineSubmission(prompt(title), locale)?.answer);
}

test("the offline submission answer writes in the locale and scores a keyboard off topic", () => {
  const zh = read("My new keyboard", "zh-CN");
  assert.equal(zh.rubric.fit.score, 1);
  assert.equal(zh.rubric.impact.why, "离线示例：不会改变工作方式");
  assert.equal(read("Agents in CI", "zh-CN").rubric.fit.why, "离线示例：AI 开发的一手信息");
  assert.match(read("Agents in CI", "ja").headline ?? "", /^オフライン例：/u);
  assert.doesNotMatch(JSON.stringify(read("Agents in CI", "en")), /\p{Script=Han}/u);
});

test("a prompt that is not a submission has no offline answer", () => {
  assert.equal(offlineSubmission({ title: "x", notes: "y" }, "en"), null);
});
