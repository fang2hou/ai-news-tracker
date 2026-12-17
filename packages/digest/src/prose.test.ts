import assert from "node:assert/strict";
import { test } from "node:test";

import { endsWhole, proseFindings, wholeSentences, withoutItemNumbers } from "./prose.ts";

const SECTION = new Set([19, 97, 82, 44, 20, 95, 111]);

test("item numbers the model wrote into a paragraph are taken out, closed or not", () => {
  const cases: readonly (readonly [string, string])[] = [
    [
      "远程 SSH 主机连上旧服务端时会自动升级到与桌面端一致的版本。 [19 97",
      "远程 SSH 主机连上旧服务端时会自动升级到与桌面端一致的版本。",
    ],
    [
      "Anthropic 订阅在服务端暂停或到限时后不再自动续写。 [82 44 20",
      "Anthropic 订阅在服务端暂停或到限时后不再自动续写。",
    ],
    ["改动写法以 `@@:` 开头。 [95 111", "改动写法以 `@@:` 开头。"],
    ["默认打开。 [19, 97]", "默认打开。"],
    ["默认打开。[19][97]", "默认打开。"],
    ["默认打开（82、44）。随后", "默认打开。随后"],
    ["默认打开。 95 111", "默认打开。"],
    ["默认打开。 [95, 111,", "默认打开。"],
  ];
  for (const [text, expected] of cases) assert.equal(withoutItemNumbers(text, SECTION), expected);
});

test("versions, indexes, code and numbers that are not items stay", () => {
  for (const text of [
    "升到 2.1.346。",
    "数组写成 `a[19, 97]` 即可。",
    "取 items[19] 的值。",
    "共有（3 个）选项。",
    "前 20 个会话里，19 个成功。",
    "见第 (5) 条。",
    "版本 v19.6.0",
    "`[19 97`",
  ]) {
    assert.equal(withoutItemNumbers(text, SECTION), text);
  }
});

test("a paragraph is whole when it ends a sentence, a closing quote, bracket or code span allowed", () => {
  for (const text of [
    "设为 `strict`。",
    "他说：“已经修复。”",
    "（详见发布说明。）",
    "Set it to `strict`.",
    "It works!",
    "运行。`npm test`",
  ]) {
    assert.ok(endsWhole(text), text);
  }
  for (const text of [
    "要全部放行，就把 `sandbox.credentials.preset` 设为",
    "版本。 [19 97",
    "Set it to `strict`",
    "设为 `strict`",
  ]) {
    assert.ok(!endsWhole(text), text);
  }
});

test("a cut paragraph goes back to its last complete sentence", () => {
  assert.equal(
    wholeSentences(
      "沙箱命令默认不读取凭据。要给单个路径放行，就写进 `a.b`；要全部放行，就把 `sandbox.credentials.preset` 设为",
    ),
    "沙箱命令默认不读取凭据。",
  );
  assert.equal(wholeSentences("升到 2.1.346。随后又升到 2.1"), "升到 2.1.346。");
  assert.equal(wholeSentences("He said “done.” Then"), "He said “done.”");
  assert.equal(wholeSentences("运行 `a。b` 之后"), null);
  assert.equal(wholeSentences("要全部放行，就把"), null);
});

test("the findings name every paragraph a reader would see as broken", () => {
  const ref = { entry: "a".repeat(64), label: "A" };
  const paragraph = (text: string, refs = [ref]) => ({ text, refs });
  const findings = proseFindings({
    headline: "头条",
    lede: "开篇。",
    sections: [
      {
        heading: "一",
        paragraphs: [
          paragraph("完整。"),
          paragraph("要全部放行，就把 `sandbox.credentials.preset` 设为"),
          paragraph("版本一致。 [19 97"),
        ],
      },
      { heading: "二", paragraphs: [paragraph("设为 `strict。"), paragraph("没有链接。", [])] },
    ],
  });
  assert.deepStrictEqual(findings, [
    { section: 1, paragraph: 2, check: "unended" },
    { section: 1, paragraph: 3, check: "unended" },
    { section: 1, paragraph: 3, check: "item_numbers" },
    { section: 2, paragraph: 1, check: "open_code" },
    { section: 2, paragraph: 2, check: "uncited" },
  ]);
});
