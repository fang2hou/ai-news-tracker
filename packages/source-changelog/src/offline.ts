import type { LocaleId } from "@tracker/engine";
import { z } from "zod";

// An offline stand-in for the model on this source's prompt, for end-to-end tests and local runs
// that have no network. It writes in the deployment's locale and says it is an offline reading.

const SUMMARY: Readonly<Record<LocaleId, (title: string) => string>> = {
  "zh-CN": (title) => `离线示例：${title} 的要点摘自原文。`,
  ja: (title) => `オフライン例：${title} の要点を原文から抜き出しました。`,
  en: (title) => `Offline sample: the main points of ${title}, taken from the original.`,
};

const releasePrompt = z.object({ title: z.string(), notes: z.string() });

const CATEGORIES = ["new", "change", "fix"] as const;

// The notes' own list items, without markup or links, as a model might restate them.
function noteLines(notes: string): string[] {
  return notes
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[-*+]\s+/u.test(line))
    .map((line) =>
      line
        .replace(/^[-*+]\s+/u, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
        .replace(/https?:\/\/\S+/gu, "")
        .replace(/[*_`\\<>#[\]]/gu, "")
        .replace(/\s+/gu, " ")
        .trim(),
    )
    .filter((line) => line.length >= 12)
    .map((line) => (line.length > 170 ? `${line.slice(0, 169)}…` : line));
}

/**
 * The offline answer to a release prompt: the first three list items of the notes as points, or
 * null when `prompt` is not this source's. `title` is the release it was asked about.
 */
export function offlineRelease(
  prompt: unknown,
  locale: LocaleId,
): { readonly title: string; readonly answer: unknown } | null {
  const release = releasePrompt.safeParse(prompt);
  if (!release.success) return null;
  const { title, notes } = release.data;
  const points = noteLines(notes)
    .slice(0, 3)
    .map((text, index) => ({
      category: CATEGORIES[index % CATEGORIES.length],
      protected: index % CATEGORIES.length === 0,
      text,
      implication: null,
    }));
  return {
    title,
    answer: {
      summary: SUMMARY[locale](title.slice(0, 120)),
      points,
      impact: points.length === 0 ? 0 : 2,
    },
  };
}
