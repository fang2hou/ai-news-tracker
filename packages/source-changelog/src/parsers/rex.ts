import { AppError } from "@tracker/kernel";

import { decodeEntities, htmlToMarkdown } from "./html.ts";
import type { Parser, Release } from "./release.ts";

const ENTRY = /<li\b(?=[^>]*\sclass="release(?:\s[^"]*)?")(?=[^>]*\sid="([\w.-]{1,150})")[^>]*>/gu;
const TIME = /<time\b[^>]*\sdatetime="(\d{4}-\d{2}-\d{2}T[\d:.]+Z)"[^>]*>/u;
const TITLE = /<h2\b[^>]*>\s*<a\b[^>]*>([^<]+)<\/a>/u;
const NOTES = /<div\b[^>]*\sclass="devlog-prose notes(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/article\s*>/u;
const VERSION = /^(?:mac|ios|windows|server)-(\d+\.\d+\.\d+(?:-[\w.]+)?)$/u;

/** The official Rex changelog, keyed by its platform and version anchors. */
export const rexParser: Parser = {
  ordering: "date",
  parse(html) {
    const entries = [...html.matchAll(ENTRY)];
    const releases: Release[] = [];
    for (const [index, match] of entries.entries()) {
      const marker = match[1] ?? "";
      const body = html.slice(match.index + match[0].length, entries[index + 1]?.index);
      const date = TIME.exec(body)?.[1];
      const publishedAt = date === undefined ? NaN : Date.parse(date);
      const label = decodeEntities(TITLE.exec(body)?.[1] ?? "").trim();
      const notes = htmlToMarkdown(NOTES.exec(body)?.[1] ?? "");
      const version = VERSION.exec(marker)?.[1];
      if (!Number.isFinite(publishedAt) || label === "" || notes === "" || version === undefined) {
        throw new AppError("invalid_response", "A Rex changelog entry is incomplete", {
          details: { marker },
        });
      }
      releases.push({ marker, publishedAt, label, surface: null, version, notes });
    }
    return releases;
  },
};
