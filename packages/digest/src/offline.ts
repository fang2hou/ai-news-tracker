import type { LocaleId } from "@tracker/engine";
import { z } from "zod";

// An offline stand-in for the model on the digests' prompts, for end-to-end tests and local runs
// that have no network. It writes in the deployment's locale and says it is an offline issue.

const HEADLINE: Readonly<Record<LocaleId, (title: string) => string>> = {
  "zh-CN": (title) => `离线示例：${title}`,
  ja: (title) => `オフライン例：${title}`,
  en: (title) => `Offline sample: ${title}`,
};

const TEXT: Readonly<Record<LocaleId, (summary: string) => string>> = {
  "zh-CN": (summary) => `离线示例段落。${summary}`,
  ja: (summary) => `オフライン例の段落です。${summary}`,
  en: (summary) => `An offline sample paragraph. ${summary}`,
};

const HEADING: Readonly<Record<LocaleId, string>> = {
  "zh-CN": "离线示例",
  ja: "オフライン例",
  en: "Offline sample",
};

const dailyPrompt = z.object({
  digest: z.literal("daily"),
  items: z.array(
    z.object({
      n: z.number(),
      importance: z.number(),
      headline: z.string(),
      summary: z.string().optional(),
    }),
  ),
});

/**
 * The offline answer to a digest prompt, or null when `prompt` is not a digest's: one section on
 * the weightiest item, citing it, or no section when no item has a tier.
 */
export function offlineIssue(prompt: unknown, locale: LocaleId): unknown {
  const daily = dailyPrompt.safeParse(prompt);
  if (!daily.success) return null;
  const [first] = daily.data.items;
  if (first === undefined || first.importance === 0) return { headline: "", sections: [] };
  return {
    headline: HEADLINE[locale](first.headline.slice(0, 40)),
    sections: [
      {
        heading: HEADING[locale],
        text: TEXT[locale](first.summary ?? first.headline),
        items: [first.n],
      },
    ],
  };
}
