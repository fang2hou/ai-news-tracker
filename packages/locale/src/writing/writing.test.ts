import assert from "node:assert/strict";
import { test } from "node:test";

import { pack } from "../pack.ts";

const zhCNDirective =
  "Write every prose field in Simplified Chinese, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source. Citation quotes are the exception: leave them in their original language, unchanged.";
const zhCNRules = [
  "用直接的动词，不要用“进行、加以、予以、作出、开展、实现”套一个名词（写“重建索引”，不写“对索引进行重建”）。",
  "不要用“在……的背景下”“在……的情况下”“通过……的方式”“对于……而言”这类从英文搬过来的框架；按中文的话题—评论顺序直接说。",
  "一个名词前面最多两个“的”；不要为了对应英文被动句而用“被”。",
  "句子短，一句话说一件事。不用网络用语，也不用四字词堆排场。",
  "已经通行的英文标识符、命令、产品名和版本号保持原样，不要翻译，也不要加中文引号。",
];

const jaDirective =
  "Write every prose field in Japanese, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source. Citation quotes are the exception: leave them in their original language, unchanged.";
const jaRules = [
  "文体は常体（だ・である調）に統一し、です・ます調を混ぜない。要点の箇条書きは体言止めでもよい。",
  "「〜を行う」「〜を実施する」「〜において」「〜に関して」のような名詞化や回りくどい言い回しを避け、具体的な動詞で書く（「インデックスの再構築を行う」ではなく「インデックスを再構築する」）。",
  "「〜することができる」は「〜できる」、「〜となっている」は「〜だ」のように短く言い切る。",
  "一文を短くし、一つの文では一つの要点だけを書く。英語の語順をそのまま持ち込まず、「〜によって〜される」のような直訳調の受け身を使わない。",
  "英語の識別子、コマンド、製品名、バージョン番号は原文の表記を保つ。カタカナに置き換えず、かぎ括弧で囲まない。",
];

const enDirective =
  "Write every prose field in English, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source. Citation quotes are the exception: leave them in their original language, unchanged.";
const enRules = [
  "Use direct verbs and plain technical language. Name what changed and who it affects.",
  "Keep sentences short and make one point per sentence.",
  "Keep established identifiers, commands, product names, and version strings intact.",
];

const expected = {
  "zh-CN": [zhCNDirective, zhCNRules],
  ja: [jaDirective, jaRules],
  en: [enDirective, enRules],
} as const;

for (const id of ["zh-CN", "ja", "en"] as const) {
  test(`${id}: the first line is the language directive`, () => {
    const [first] = pack(id).writingRules.split("\n");
    assert.equal(first, expected[id][0]);
  });

  test(`${id}: the carried rules follow the directive unchanged`, () => {
    const [, ...rest] = pack(id).writingRules.split("\n");
    assert.deepEqual(rest, expected[id][1]);
  });
}
