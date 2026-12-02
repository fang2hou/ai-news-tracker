import type { LocaleId } from "@tracker/engine";
import { z } from "zod";

// An offline stand-in for the model on this source's prompt, for end-to-end tests and local runs
// that have no network. It writes in the deployment's locale and says it is an offline reading.

interface Words {
  readonly mark: string;
  readonly offTopic: Readonly<Record<"fit" | "impact" | "substance" | "evidence", string>>;
  readonly inFocus: Readonly<Record<"fit" | "impact" | "substance" | "evidence", string>>;
}

const WORDS: Readonly<Record<LocaleId, Words>> = {
  "zh-CN": {
    mark: "离线示例：",
    offTopic: {
      fit: "不是 AI 开发的话题",
      impact: "不会改变工作方式",
      substance: "以个人感想为主",
      evidence: "基于亲身经历",
    },
    inFocus: {
      fit: "AI 开发的一手信息",
      impact: "可供团队参考",
      substance: "有实测数据",
      evidence: "步骤可以复现",
    },
  },
  ja: {
    mark: "オフライン例：",
    offTopic: {
      fit: "AI 開発の話題ではない",
      impact: "働き方は変わらない",
      substance: "個人の感想が中心",
      evidence: "実体験に基づく",
    },
    inFocus: {
      fit: "AI 開発の一次情報",
      impact: "チームの参考になる",
      substance: "実測データがある",
      evidence: "手順を再現できる",
    },
  },
  en: {
    mark: "Offline sample: ",
    offTopic: {
      fit: "Not about AI development",
      impact: "Does not change how anyone works",
      substance: "Mostly personal impressions",
      evidence: "Based on first-hand experience",
    },
    inFocus: {
      fit: "First-hand news on AI development",
      impact: "Useful to other teams",
      substance: "Has measured data",
      evidence: "The steps can be reproduced",
    },
  },
};

const submissionPrompt = z.object({
  url: z.string(),
  title: z.string().nullable(),
  text: z.string().nullable(),
  note: z.string().nullable(),
});

/**
 * The offline answer to a submission prompt, or null when `prompt` is not this source's. It
 * restates the text or the note, and scores a piece about a keyboard as off topic and anything
 * else as a first-hand piece in focus. `url` is the submission it was asked about.
 */
export function offlineSubmission(
  prompt: unknown,
  locale: LocaleId,
): { readonly url: string; readonly answer: unknown } | null {
  const submission = submissionPrompt.safeParse(prompt);
  if (!submission.success) return null;
  const { url, title, text, note } = submission.data;
  const words = WORDS[locale];
  const body = (text ?? note ?? url).slice(0, 170);
  const offTopic = /keyboard/iu.test(`${title ?? ""} ${body}`);
  const why = offTopic ? words.offTopic : words.inFocus;
  const scores = offTopic
    ? { fit: 1, impact: 0, substance: 1, evidence: 2 }
    : { fit: 3, impact: 2, substance: 3, evidence: 3 };
  return {
    url,
    answer: {
      headline: `${words.mark}${(title ?? url).slice(0, 120)}`,
      summary: `${words.mark}${body.slice(0, 120)}`,
      points: [{ text: body, implication: null }],
      rubric: {
        fit: { score: scores.fit, why: `${words.mark}${why.fit}` },
        impact: { score: scores.impact, why: `${words.mark}${why.impact}` },
        substance: { score: scores.substance, why: `${words.mark}${why.substance}` },
        evidence: { score: scores.evidence, why: `${words.mark}${why.evidence}` },
      },
    },
  };
}
