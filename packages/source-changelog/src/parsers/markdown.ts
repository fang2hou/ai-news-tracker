import type { Parser, Release } from "./release.ts";

const VERSION = /^\[?v?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)\]?(?=[\s([\]]|$)/u;
const RELEASE_DATE = /^([A-Z][a-z]+ \d{1,2}, \d{4})$/mu;
// A release is a `##`–`######` heading or a line that is entirely bold, whose text starts with
// a version. Any other `##` heading names a product surface.
const RELEASE_LINE = /^(?:(#{2,6})[ \t]+(.+?)|\*\*(.+?)\*\*)[ \t]*$/gmu;
const ANY_HEADING_LINE = /^(?:(#{1,6})[ \t]+(.+?)|\*\*(.+?)\*\*)[ \t]*$/gmu;
const SURFACE_HEADING = /^##[ \t]+(.+?)[ \t]*$/gmu;

export function readMarkdownTitle(markdown: string): {
  readonly title: string;
  readonly version: string | null;
} {
  const title = markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/[*`]/gu, "")
    .trim();
  return { title, version: VERSION.exec(title)?.[1] ?? null };
}

// The date line a release gives in its first few lines, as "November 30, 2026".
function releaseDate(notes: string): number | null {
  const date = RELEASE_DATE.exec(notes.split("\n").slice(1, 6).join("\n"))?.[1];
  if (date === undefined) return null;
  const at = Date.parse(`${date} UTC`);
  return Number.isFinite(at) ? at : null;
}

/** Releases under the headings or bold lines `lines` matches, in page order. */
export function markdownReleases(text: string, lines: RegExp): Release[] {
  const starts: { start: number; fields: Omit<Release, "notes" | "publishedAt"> }[] = [];
  let surface: string | null = null;
  for (const match of text.matchAll(lines)) {
    const { title, version } = readMarkdownTitle(match[2] ?? match[3] ?? "");
    if (version === null) {
      if (match[1] === "##") surface = title;
      continue;
    }
    const label = surface === null ? title : `${surface} ${title}`;
    starts.push({ start: match.index, fields: { marker: label, label, surface, version } });
  }
  return starts.map(({ start, fields }, index) => {
    const notes = text.slice(start, starts[index + 1]?.start).trim();
    return { ...fields, notes, publishedAt: releaseDate(notes) };
  });
}

// A `##` heading without a version starts a surface. Splitting there first keeps the last
// release of one surface from swallowing the next surface's heading and introduction.
function surfaceBlocks(text: string): string[] {
  const boundaries = [0];
  for (const heading of text.matchAll(SURFACE_HEADING)) {
    if (readMarkdownTitle(heading[1] ?? "").version === null) boundaries.push(heading.index);
  }
  return boundaries.map((start, index) => text.slice(start, boundaries[index + 1]));
}

/**
 * A Markdown changelog with one release per heading or bold line (`**2.1.333**`,
 * `### [v2.37.0](…)`), each followed within five lines by a date such as "November 30, 2026",
 * optionally grouped by `##` surface headings. Claude Code and Antigravity serve this form.
 */
export const markdownParser: Parser = {
  ordering: "version",
  parse: (text) => surfaceBlocks(text).flatMap((block) => markdownReleases(block, RELEASE_LINE)),
};

export { ANY_HEADING_LINE };
