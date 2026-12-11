import { AppError } from "@tracker/kernel";

import { decodeEntities, htmlToMarkdown } from "./html.ts";
import type { Parser, Release } from "./release.ts";

const ENTRY = /<li\b(?=[^>]*\sdata-product=")[^>]*\sid="([\w-]{1,150})"[^>]*>/gu;
const LIST_TAG = /<li\b[^>]*>|<\/li\s*>/gu;
const TIME = /<time\b[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/time>/u;
const TITLE = /<h3\b[^>]*>\s*<span\b[^>]*>([\s\S]+?)<button\b/u;
const ARTICLE = /<article\b[^>]*>([\s\S]*)<\/article\s*>/u;

// The entry's body up to its own closing `</li>`, counting the lists nested in its notes.
function entryBody(html: string, start: number): string | null {
  LIST_TAG.lastIndex = start;
  let depth = 1;
  for (let tag = LIST_TAG.exec(html); tag !== null; tag = LIST_TAG.exec(html)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.index);
  }
  return null;
}

function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/gu, " "))
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * The ChatGPT and Codex changelog (HTML): one `<li id=… data-product=…>` per entry, dated by a
 * `<time>` element and titled by the `<h3>` before its copy-link button. Entries are told apart
 * by their anchor id, since many carry no version. An entry whose parts are missing fails the
 * page rather than being skipped, so a layout change is noticed.
 */
function parseEntries(html: string, desktopOnly: boolean): readonly Release[] {
  const releases: Release[] = [];
  for (const match of html.matchAll(ENTRY)) {
    if (desktopOnly) {
      const topics = /\sdata-codex-topics="([^"]*)"/u.exec(match[0])?.[1]?.split(",");
      if (!topics?.includes("codex-app")) continue;
    }
    const marker = match[1] ?? "";
    const body = entryBody(html, match.index + match[0].length);
    const date = body?.match(TIME)?.[1];
    const title = body?.match(TITLE)?.[1];
    const publishedAt = Date.parse(`${date}T00:00:00Z`);
    if (body === null || title === undefined || !Number.isFinite(publishedAt)) {
      throw new AppError("invalid_response", "A ChatGPT changelog entry has no date or title", {
        details: { marker },
      });
    }
    const label = plainText(title);
    releases.push({
      marker,
      label,
      surface: null,
      version: /\s(\d+\.\d+(?:\.\d+)?)$/u.exec(label)?.[1] ?? null,
      publishedAt,
      notes: htmlToMarkdown(ARTICLE.exec(body)?.[1] ?? body),
    });
  }
  return releases;
}

export const openAiParser: Parser = {
  ordering: "date",
  parse: (html) => parseEntries(html, false),
};
export const openAiDesktopParser: Parser = {
  ordering: "date",
  parse: (html) => parseEntries(html, true),
};
