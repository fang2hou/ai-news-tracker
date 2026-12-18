import type { LocaleId } from "@tracker/engine";

// Each digest's name, per locale: the site's navigation, the archive and the issue titles.
export const TITLES = {
  daily: { "zh-CN": "日报", ja: "日報", en: "Daily brief" },
  weekly: { "zh-CN": "周报", ja: "週報", en: "Weekly report" },
} as const satisfies Readonly<Record<string, Readonly<Record<LocaleId, string>>>>;

// The weekly report's headline when its lead lost text it was written from: it claims nothing.
export const NEUTRAL_HEADLINE = {
  "zh-CN": "本周回顾",
  ja: "今週のまとめ",
  en: "The week in review",
} as const satisfies Readonly<Record<LocaleId, string>>;

// The heading of a section the weekly report adds for a primary tool's breaking releases the plan
// left out.
export const RELEASE_HEADING = {
  "zh-CN": (product: string) => `${product} 更新`,
  ja: (product: string) => `${product} の更新`,
  en: (product: string) => `${product} updates`,
} as const satisfies Readonly<Record<LocaleId, (product: string) => string>>;

/**
 * How long a piece runs, per locale, from its reading time. Chinese and Japanese are counted in
 * characters at roughly 400 and 450 a minute; English in words at roughly 220 a minute. The daily
 * brief takes two to three minutes, the weekly report five to ten. The prompt asks for the range;
 * nothing cuts the answer to it. A Latin word, number or code identifier inside Chinese or
 * Japanese counts as two characters: at about 220 words a minute it reads in the time of two,
 * and counting its letters would spend the budget of a day heavy with identifiers on spelling.
 */
export interface Lengths {
  readonly unit: string;
  readonly daily: readonly [number, number];
  readonly weekly: readonly [number, number];
  // A headline and a section heading, in the same unit.
  readonly headline: number;
  readonly heading: number;
}

export const LENGTHS: Readonly<Record<LocaleId, Lengths>> = {
  "zh-CN": {
    unit: "Chinese characters (count each Latin word, number or code identifier as two)",
    daily: [800, 1200],
    weekly: [2000, 4000],
    headline: 30,
    heading: 12,
  },
  ja: {
    unit: "characters (count each Latin word, number or code identifier as two)",
    daily: [900, 1300],
    weekly: [2250, 4500],
    headline: 35,
    heading: 14,
  },
  en: { unit: "words", daily: [450, 650], weekly: [1100, 2200], headline: 12, heading: 5 },
};

const LATIN = /[\p{Script=Latin}\p{Nd}][\p{Script=Latin}\p{Nd}._\-/:@+#%$'’]*/gu;
const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

/** A text's length in the unit `LENGTHS` gives for the locale. */
export function readingLength(text: string, locale: LocaleId): number {
  if (locale === "en") return text.split(/\s+/u).filter(Boolean).length;
  let latin = 0;
  // Backticks are markup the page turns into code spans; they take no reading time.
  const rest = text.replaceAll("`", "").replace(LATIN, () => {
    latin += 1;
    return "";
  });
  const others = Array.from(GRAPHEMES.segment(rest.replace(/\s/gu, ""))).length;
  return others + 2 * latin;
}
