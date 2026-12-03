import type { WritingMessages } from "./messages.ts";

const rules = [
  "Write every prose field in Japanese, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source.",
  "文体は常体（だ・である調）に統一し、です・ます調を混ぜない。要点の箇条書きは体言止めでもよい。",
  "「〜を行う」「〜を実施する」「〜において」「〜に関して」のような名詞化や回りくどい言い回しを避け、具体的な動詞で書く（「インデックスの再構築を行う」ではなく「インデックスを再構築する」）。",
  "「〜することができる」は「〜できる」、「〜となっている」は「〜だ」のように短く言い切る。",
  "一文を短くし、一つの文では一つの要点だけを書く。英語の語順をそのまま持ち込まず、「〜によって〜される」のような直訳調の受け身を使わない。",
  "英語の識別子、コマンド、製品名、バージョン番号は原文の表記を保つ。カタカナに置き換えず、かぎ括弧で囲まない。",
  "出典が主張しているだけの内容は「〜によると」「〜という」で出典を示す。題名、コメント、記事、投稿のように人でないものを「述べる」「主張する」の主語にせず、「〜と主張する」「〜と述べる」で終わる文を重ねない。",
];

export const writingJa = { "writing.rules": rules.join("\n") } satisfies WritingMessages;
