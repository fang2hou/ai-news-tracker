import type { LocaleId } from "@tracker/engine";

// Each digest's name, per locale: the site's navigation, the archive and the issue titles.
export const TITLES = {
  daily: { "zh-CN": "日报", ja: "日報", en: "Daily brief" },
  weekly: { "zh-CN": "周报", ja: "週報", en: "Weekly report" },
} as const satisfies Readonly<Record<string, Readonly<Record<LocaleId, string>>>>;

/**
 * How long a piece runs, per locale, from its reading time. Chinese and Japanese are counted in
 * characters at roughly 400 and 450 a minute; English in words at roughly 220 a minute. The daily
 * brief takes two to three minutes, the weekly report five to ten. The prompt asks for the range;
 * nothing cuts the answer to it.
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
    unit: "Chinese characters (count each letter or digit of a Latin word as one)",
    daily: [800, 1200],
    weekly: [2500, 4500],
    headline: 30,
    heading: 12,
  },
  ja: {
    unit: "characters (count each letter or digit of a Latin word as one)",
    daily: [900, 1300],
    weekly: [2800, 5000],
    headline: 35,
    heading: 14,
  },
  en: { unit: "words", daily: [450, 650], weekly: [1100, 2200], headline: 12, heading: 5 },
};
