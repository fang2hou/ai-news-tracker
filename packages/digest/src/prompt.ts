import { PLAIN_PROSE, READER_PROFILE, profileSchema } from "@tracker/editorial";
import type { LocalePack } from "@tracker/engine";

import { LENGTHS } from "./terms.ts";

const READERS = profileSchema.parse({}).readers;

// Prompt text both digests share. Each part sits in its own tag, as in the sources' prompts, so a
// rule is read inside its section; the hardest rules come again at the end, where a long prompt
// is held best.

export function readers(): string[] {
  return ["<readers>", `The readers are ${READERS}.`, ...READER_PROFILE, "</readers>"];
}

export function lengthOf(locale: LocalePack, piece: "daily" | "weekly"): string {
  const lengths = LENGTHS[locale.id];
  const [min, max] = lengths[piece];
  return `${min} to ${max} ${lengths.unit}`;
}

export function style(locale: LocalePack): string[] {
  return [
    "<style>",
    ...PLAIN_PROSE,
    "Report what changed and what it means for the reader's work. Never restate what a heading or the headline already says, and never describe the period as a whole (a busy day, a quiet week, this week's highlights). Use no closing summary and no advice addressed to the reader.",
    "Never mention the supplied material itself: not the items, the summaries, the readings, the numbers, the importance, nor whether something was sent. Report the news.",
    "Write product names, versions, commands, settings and model names exactly as given. Put a command, flag, setting, file name or code identifier in backticks; use no other markup and no URL, because the page adds the links.",
    locale.writingRules,
    "</style>",
  ];
}

export function fieldBounds(locale: LocalePack): string {
  const lengths = LENGTHS[locale.id];
  return `headline: at most ${lengths.headline} ${lengths.unit}. heading: at most ${lengths.heading} ${lengths.unit}, naming the product or theme, not a sentence.`;
}

// The first paragraph carries the biggest story and may take more of the length than the rest.
export function paragraphBounds(locale: LocalePack): string {
  const lengths = LENGTHS[locale.id];
  const [, max] = lengths.daily;
  const first = Math.round((max * 0.3) / 10) * 10;
  const other = Math.round((max * 0.2) / 10) * 10;
  return `The first paragraph runs at most ${first} ${lengths.unit} and every other at most ${other}.`;
}
