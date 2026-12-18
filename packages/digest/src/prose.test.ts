import assert from "node:assert/strict";
import { test } from "node:test";

import {
  endsWhole,
  fitted,
  proseFindings,
  spacedHan,
  straightCode,
  strayItemNumbers,
  wholeSentences,
  withoutItemNumbers,
} from "./prose.ts";

const SECTION = new Set([19, 97, 82, 44, 20, 95, 111]);

test("item numbers the model left unclosed or bare where a citation goes are taken out", () => {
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
    ["默认打开 [19, 97。随后", "默认打开。随后"],
    ["默认打开。 [95, 111,", "默认打开。"],
  ];
  for (const [text, expected] of cases) assert.equal(withoutItemNumbers(text, SECTION), expected);
});

test("a bracketed run of item numbers that is not where a citation goes stays, as a value would", () => {
  const items = new Set([2, 5]);
  for (const text of [
    "请把重试间隔设置为 [2, 5] 秒。",
    "重试间隔为（2、5）秒。",
    "默认打开（2、5），随后关闭。",
    "可选 [2] 或 [5] 两档。",
  ]) {
    assert.equal(withoutItemNumbers(text, items), text);
  }
});

test("a closed run of item numbers is never removed, and where a citation goes it is a slip to write again", () => {
  const items = new Set([2, 5, 19, 97]);
  for (const text of [
    "请把重试间隔设置为 [2, 5]。",
    "默认打开。 [19, 97]",
    "默认打开。[19][97]",
    "默认打开（2、5）。随后",
  ]) {
    assert.equal(withoutItemNumbers(text, items), text);
    assert.ok(strayItemNumbers(text, items), text);
  }
  assert.equal(withoutItemNumbers("设置为 [19 97。", items), "设置为。");
});

test("a run of item numbers before a clause break is a stray citation; one a unit follows is a value", () => {
  const items = new Set([2, 5]);
  assert.ok(strayItemNumbers("默认打开（2、5），随后关闭。", items));
  assert.ok(strayItemNumbers("默认打开 [2]; 随后关闭。", items));
  assert.ok(!strayItemNumbers("请把重试间隔设置为 [2, 5] 秒。", items));
  assert.ok(!strayItemNumbers("可选 [2] 或 [5] 两档。", items));
  assert.ok(!strayItemNumbers("默认打开（3），随后关闭。", items));
  assert.ok(!strayItemNumbers("数组 `a[2],` 即可。", items));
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

test("Chinese text gets one space next to Latin words, digits and code, as the readings write it", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["禁止用Claude开发或改进", "禁止用 Claude 开发或改进"],
    ["Chrome将在2027年3月15日停止", "Chrome 将在 2027 年 3 月 15 日停止"],
    ["可用Claude Code里的`/feedback`报告误报。", "可用 Claude Code 里的 `/feedback` 报告误报。"],
    ["约76%的用户", "约 76% 的用户"],
    ["已保存的 SSH 和云登录", "已保存的 SSH 和云登录"],
    ["GPT‑6.3 Astra压低代理成本", "GPT‑6.3 Astra 压低代理成本"],
    ["（NSA）上周", "（NSA）上周"],
  ];
  for (const [text, expected] of cases) assert.equal(spacedHan(text), expected);
});

test("code spans and URLs keep their own spacing", () => {
  assert.equal(spacedHan("运行 `echo 中文abc` 即可。"), "运行 `echo 中文abc` 即可。");
  assert.equal(spacedHan("运行 `a中` 和`b`。"), "运行 `a中` 和 `b`。");
  assert.equal(spacedHan("见 https://example.com/a中文"), "见 https://example.com/a中文");
});

test("curly quotes inside code spans become straight, and prose keeps its own", () => {
  assert.equal(
    straightCode(
      "把 `sandbox.credentials.preset` 设为 `“none”`，并写 `parentSettingsBehavior: “merge”`。",
    ),
    '把 `sandbox.credentials.preset` 设为 `"none"`，并写 `parentSettingsBehavior: "merge"`。',
  );
  assert.equal(straightCode("运行 `echo ‘a’` 后，他说“好”。"), "运行 `echo 'a'` 后，他说“好”。");
  assert.equal(straightCode("他说“好”，`未闭合"), "他说“好”，`未闭合");
});

test("a code span keeps the spelling of the original it was copied from", () => {
  const originals = ['Set `"none"`; without `parentSettingsBehavior: "merge"` it is off.'];
  assert.equal(
    straightCode(
      "把 `sandbox.credentials.preset` 设为 `「none」`，没有 `parentSettingsBehavior: 『merge』` 时「设置」会关掉沙盒。",
      originals,
    ),
    '把 `sandbox.credentials.preset` 设为 `"none"`，没有 `parentSettingsBehavior: "merge"` 时「设置」会关掉沙盒。',
  );
  assert.equal(straightCode("设为 `「none」`。"), "设为 `「none」`。");
  assert.equal(straightCode("设为 `「auto」`。", originals), "设为 `「auto」`。");
  const values = [
    '{"label":"「重要」"}',
    '{"label":"「資料『原文』」"}',
    '{"closing_delimiter":"」"}',
  ];
  for (const value of values) {
    assert.equal(straightCode(`写 \`${value}\`。`, values), `写 \`${value}\`。`);
  }
  assert.equal(straightCode("运行 `say “hi”`。", ["say “hi”"]), "运行 `say “hi”`。");
  assert.equal(straightCode("运行 `say “hi” now`。", ["say “hi”"]), '运行 `say "hi" now`。');
  assert.equal(straightCode("「设置」见 `x`，`未闭合「", originals), "「设置」见 `x`，`未闭合「");
});

test("a text cut to fit ends at a character inside the limit, never inside a code span or a character pair", () => {
  assert.equal(fitted("短标题", 10), "短标题");
  assert.equal(fitted("一二三四五六", 4), "一二三四");
  assert.equal(fitted("一二 `abcdef` 三", 8), "一二");
  assert.equal(fitted("一二😀三", 3), "一二");
  assert.equal(fitted("一二 三", 3), "一二");
  assert.equal(fitted("`abcdef`", 4), "");
});

test("nothing bare after the last sentence is taken for an item number", () => {
  const items = new Set([2, 3, 4, 12, 95, 111]);
  for (const text of [
    "安装步骤见图 Fig. 2",
    "迁移前请更新至 Ver. 12",
    "Done. 3 4",
    "已修复。」 2",
    "默认打开。 95 111",
  ]) {
    assert.equal(withoutItemNumbers(text, items), text);
  }
});

test("a period before a number is no sentence end, so cutting back never stops at Ver. or Fig.", () => {
  assert.equal(wholeSentences("迁移前请更新至 Ver. 12"), null);
  assert.equal(wholeSentences("第一句。见 Fig. 2 和 No. 3"), "第一句。");
  assert.equal(wholeSentences("It works. Then"), "It works.");
  assert.ok(!endsWhole("迁移前请更新至 Ver. 12"));
});
