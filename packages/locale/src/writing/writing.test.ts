import assert from "node:assert/strict";
import { test } from "node:test";

import { pack } from "../pack.ts";

const zhCNDirective =
  "Write every prose field in Simplified Chinese, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source.";
const zhCNRules = [
  "用直接的动词，不要用“进行、加以、予以、作出、开展、实现”套一个名词（写“重建索引”，不写“对索引进行重建”）。",
  "不要用“在……的背景下”“在……的情况下”“通过……的方式”“对于……而言”这类从英文搬过来的框架；按中文的话题—评论顺序直接说。",
  "一个名词前面最多连用两个“的”，长定语拆成短句；能用主动句或话题句说清时，不要照搬英文被动句，硬套“被”或“由……所……”。",
  "句子短，一句话说一件事。不用网络用语，也不用四字词堆排场。",
  "不写套话和空泛的形容：不用“值得一提的是”“总的来说”“综上”开头或收尾；不用“重磅”“赋能”“助力”“抓手”“闭环”“无缝”这类词，“全面”“显著”“大幅”只在原文给出事实或数字时才用；不用“不仅……而且……”撑句子，没有人这样认为时不写“不是……而是……”；不用破折号串起分句。",
  "已经通行的英文标识符、命令、产品名和版本号保持原样，不要翻译，也不要加中文引号。",
];

const jaDirective =
  "Write every prose field in Japanese, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source.";
const jaRules = [
  "文体は常体（だ・である調）に統一し、です・ます調を混ぜない。要点の箇条書きは体言止めでもよい。",
  "「〜を行う」「〜を実施する」「〜において」「〜に関して」「〜を通じて」のような名詞化や回りくどい言い回しを避け、具体的な動詞で書く（「インデックスの再構築を行う」ではなく「インデックスを再構築する」）。",
  "「〜することができる」「〜することが可能だ」は「〜できる」、「〜となっている」は「〜だ」のように短く言い切る。出典にない「〜と考えられる」「〜と思われる」のようなぼかしを足さない。",
  "一文を短くし、一つの文では一つの要点だけを書く。英語の語順をそのまま持ち込まず、「〜によって〜される」のような直訳調の受け身を使わない。",
  "「注目すべきは」「特筆すべきは」「総じて」「〜と言えるだろう」のような決まり文句や、「画期的」「飛躍的」「シームレスに」のような誇張語を使わない。「大幅に」などの程度語は、出典が数値や事実を示すときだけ使う。並べたり強調したりするためだけに「〜だけでなく〜も」「単なる〜ではなく〜だ」を使わず、ダッシュ（—、――）で文や節をつながない。",
  "英語の識別子、コマンド、製品名、バージョン番号は原文の表記を保つ。カタカナに置き換えず、かぎ括弧で囲まない。",
  "出典が主張しているだけの内容は、誰の主張かが分かるように書く。文末は「〜という」「〜とする」「〜と見る」「〜との指摘がある」などを使い分け、同じ言い回しを続けない。コメント、記事、題名、投稿を「述べる」「主張する」「指摘する」「報告する」の主語にせず、筆者、開発元、利用者など発言した人を主語にする。",
];

const enDirective =
  "Write every prose field in English, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source.";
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
