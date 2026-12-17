import type { DigestBody, DigestItem, DigestSection } from "@tracker/engine";
import { AppError, cleanModelText } from "@tracker/kernel";

import { itemLabel } from "./items.ts";

export interface AnsweredParagraph {
  readonly text: string;
  readonly items: readonly number[];
}

export interface AnsweredSection {
  readonly heading: string;
  readonly paragraphs: readonly AnsweredParagraph[];
}

export interface Answer {
  readonly headline: string;
  readonly lede: string | null;
  readonly sections: readonly AnsweredSection[];
}

/**
 * The issue body from the model's answer over `numbered`, the items as the prompt numbered them
 * from 1. Prose is cleaned of links and markup but never cut. An item number the prompt did not
 * give is dropped. An answer with nothing in it, no headline, lede or section, is the model
 * finding a quiet window: null. A half answer, or a headline or every section that cleans away,
 * is a model slip, so `invalid_response`, which is written again.
 */
export function toBody(answer: Answer, numbered: readonly DigestItem[]): DigestBody | null {
  if (answer.sections.length === 0) {
    const empty = answer.headline.trim() === "" && (answer.lede ?? "").trim() === "";
    if (empty) return null;
    throw new AppError("invalid_response", "The issue has a headline or lede but no section");
  }
  const sections: DigestSection[] = answer.sections.flatMap((section) => {
    const heading = cleanModelText(section.heading);
    const paragraphs = section.paragraphs.flatMap((paragraph) => {
      const text = cleanModelText(paragraph.text);
      if (text === null) return [];
      const refs = [...new Set(paragraph.items)].flatMap((n) => {
        const item = Number.isInteger(n) ? numbered[n - 1] : undefined;
        return item === undefined ? [] : [{ entry: item.entry.id, label: itemLabel(item) }];
      });
      return [{ text, refs }];
    });
    return heading === null || paragraphs.length === 0 ? [] : [{ heading, paragraphs }];
  });
  const headline = cleanModelText(answer.headline);
  if (headline === null || sections.length === 0) {
    throw new AppError("invalid_response", "The issue has no readable headline or section");
  }
  const lede = answer.lede === null ? null : cleanModelText(answer.lede);
  return { headline, lede, sections };
}
