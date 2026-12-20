import { PLAIN_PROSE, READER_PROFILE } from "@tracker/editorial";
import type { Profile } from "@tracker/editorial";
import type { LocalePack } from "@tracker/engine";

import { LENGTHS } from "./terms.ts";

// Prompt text both digests share. Each part sits in its own tag, as in the sources' prompts, so a
// rule is read inside its section; the hardest rules come again at the end, where a long prompt
// is held best.

export function readers(profile: Profile): string[] {
  return [
    "<readers>",
    `The readers are ${profile.readers}.`,
    `They follow ${profile.topics.join("; ")}.`,
    ...(profile.products.length === 0
      ? []
      : [
          `They use ${profile.products.join(", ")} every day, so news that changes one of these matters more to them than news of a tool they do not use.`,
        ]),
    ...READER_PROFILE,
    "</readers>",
  ];
}

export function lengthOf(locale: LocalePack, piece: "daily" | "weekly"): string {
  const lengths = LENGTHS[locale.id];
  const [min, max] = lengths[piece];
  return `${min} to ${max} ${lengths.unit}`;
}

const HEADLINE_OPENER = ", never by restating the headline";

// `headlineShown` is false where readers never see the headline, so no prose may lean on it and
// the shared register drops its rule against opening on the headline.
export function style(locale: LocalePack, headlineShown = true): string[] {
  return [
    "<style>",
    ...(headlineShown ? PLAIN_PROSE : PLAIN_PROSE.map((line) => line.replace(HEADLINE_OPENER, ""))),
    'Write every prose field naturally in the target language, as an editor of that language would: use concrete subjects and direct verbs, recast passive wrappers and abstract noun stacks into plain clauses, and state consequences directly without meta-framing (such as "This means that", "This allows", "这意味着", or "これにより").',
    `Never restate what ${headlineShown ? "the headline or a heading" : "a section heading"} already says, never describe the period as a whole (such as a busy day, a quiet week, or today's highlights), and use no closing summary, predictions, or advice addressed to the reader. Hedge only where an item itself is uncertain; attribute unverified assertions, forecasts, or vendor-reported claims to their author.`,
    "Report the news itself. Never refer to the supplied material: not the items, summaries, points, notes, discussions, item numbers, importance scores, nor whether something was sent.",
    "Wrap an identifier, command, flag, path, setting key or version string in single backticks, as in `claude auth login` or `todo.backend`; keep product names, model names, plan names and ordinary prose bare, preserving exact spelling and casing. Use no other markup anywhere (no bold, headings, bullets, bracketed links or code blocks) and write no URL, domain name, numbered marker such as [1], or citation prefix, because the page adds the links.",
    locale.writingRules,
    "</style>",
  ];
}

export function fieldBounds(locale: LocalePack): string {
  const lengths = LENGTHS[locale.id];
  return `headline: at most ${lengths.headline} ${lengths.unit}. heading: at most ${lengths.heading} ${lengths.unit}, naming the product or theme, not a sentence.`;
}

// The first paragraph opens on the biggest story in two or three sentences; the others carry
// the rest of the length.
export function paragraphBounds(locale: LocalePack): string {
  const lengths = LENGTHS[locale.id];
  const [, max] = lengths.daily;
  const first = Math.round((max * 0.15) / 10) * 10;
  const other = Math.round((max * 0.2) / 10) * 10;
  return `The first paragraph is two or three sentences and at most ${first} ${lengths.unit}; every other paragraph runs at most ${other}.`;
}
