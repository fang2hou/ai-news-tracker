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

// The weekly writer refuses a paragraph that stops mid-sentence, so a cut excerpt is quoted.
const QUOTED: Readonly<Record<LocaleId, (excerpt: string) => string>> = {
  "zh-CN": (excerpt) => `离线示例段落，摘自原文：“${excerpt}”。`,
  ja: (excerpt) => `オフライン例の段落です。原文より「${excerpt}」。`,
  en: (excerpt) => `An offline sample paragraph, from the original: “${excerpt}”.`,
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

const planPrompt = z.object({
  digest: z.literal("weekly"),
  step: z.literal("plan"),
  items: z.array(
    z.object({ n: z.number(), importance: z.number(), original: z.boolean().optional() }),
  ),
});

const sectionPrompt = z.object({
  digest: z.literal("weekly"),
  step: z.literal("section"),
  lead: z.boolean(),
  items: z.array(z.object({ n: z.number(), title: z.string(), text: z.string().optional() })),
});

// The weekly report's steps: a plan of one section on the weightiest item, then that section,
// written from the item's original.
function offlineWeekly(prompt: unknown, locale: LocaleId): unknown {
  const plan = planPrompt.safeParse(prompt);
  if (plan.success) {
    const first = plan.data.items
      .filter((one) => one.original !== false)
      .reduce<(typeof plan.data.items)[number] | undefined>(
        (best, one) => (best === undefined || one.importance > best.importance ? one : best),
        undefined,
      );
    if (first === undefined || first.importance < 2)
      return { line: "", sections: [], superseded: [] };
    return {
      line: "Offline sample.",
      sections: [{ heading: "Offline sample", focus: "The weightiest item.", items: [first.n] }],
      superseded: [],
    };
  }
  const section = sectionPrompt.safeParse(prompt);
  if (!section.success) return null;
  const [first] = section.data.items;
  const paragraph = {
    text: QUOTED[locale]((first?.text ?? first?.title ?? "").slice(0, 200)),
    items: first === undefined ? [] : [first.n],
  };
  const written = { heading: HEADING[locale], paragraphs: [paragraph] };
  if (!section.data.lead) return written;
  return {
    headline: HEADLINE[locale]((first?.title ?? "").slice(0, 40)),
    lede: QUOTED[locale](first?.title ?? ""),
    ...written,
  };
}

/**
 * The offline answer to a digest prompt, or null when `prompt` is not a digest's. The daily brief
 * gets one section on the weightiest item, citing it, or no section when no item has a tier; the
 * weekly report's steps plan and write one section on the weightiest item.
 */
export function offlineIssue(prompt: unknown, locale: LocaleId): unknown {
  const weeklyAnswer = offlineWeekly(prompt, locale);
  if (weeklyAnswer !== null) return weeklyAnswer;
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
