import type { WritingMessages } from "./messages.ts";

const rules = [
  "Write every prose field in Simplified Chinese, naturally, as a writer of that language would. Keep identifiers, commands, product names, version strings and URLs exactly as they appear in the source.",
  "用直接的动词，不要用“进行、加以、予以、作出、开展、实现”套一个名词（写“重建索引”，不写“对索引进行重建”）。",
  "不要用“在……的背景下”“在……的情况下”“通过……的方式”“对于……而言”这类从英文搬过来的框架；按中文的话题—评论顺序直接说。",
  "一个名词前面最多连用两个“的”，长定语拆成短句；能用主动句或话题句说清时，不要照搬英文被动句，硬套“被”或“由……所……”。",
  "句子短，一句话说一件事。不用网络用语，也不用四字词堆排场。",
  "不写套话和空泛的形容：不用“值得一提的是”“总的来说”“综上”开头或收尾；不用“重磅”“赋能”“助力”“抓手”“闭环”“无缝”这类词，“全面”“显著”“大幅”只在原文给出事实或数字时才用；不用“不仅……而且……”撑句子，没有人这样认为时不写“不是……而是……”；不用破折号串起分句。",
  "已经通行的英文标识符、命令、产品名和版本号保持原样，不要翻译，也不要加中文引号。",
];

export const writingZhCN = { "writing.rules": rules.join("\n") } satisfies WritingMessages;
