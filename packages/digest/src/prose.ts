import type { DigestBody } from "@tracker/engine";

// Checks and repairs of a model's paragraph text that need the report's own knowledge: which
// numbers are its items, and where a sentence ends.

const CODE = /`[^`\n]*`/gu;
const RUN = String.raw`\d{1,3}(?:\s*[,，、;；]?\s*\d{1,3})*`;
const OPEN = "[（(［[【]";
const CLOSE = "[）)］\\]】]";
// A bracket right after an ASCII word is an index, as in a[0], never a citation.
const CLOSED = new RegExp(String.raw`\s*(?<![A-Za-z0-9_])${OPEN}\s*(${RUN})\s*${CLOSE}`, "gu");
const UNCLOSED_TAIL = new RegExp(
  String.raw`\s*(?<![A-Za-z0-9_])${OPEN}\s*(${RUN})\s*[,，、;；]?\s*$`,
  "u",
);
const BARE_TAIL = new RegExp(String.raw`(?<=[。！？!?]|(?<!\d)\.)\s*(${RUN})\s*$`, "u");

function known(run: string, numbers: ReadonlySet<number>): boolean {
  return (run.match(/\d+/gu) ?? []).every((n) => numbers.has(Number(n)));
}

function outsideCode(text: string, change: (prose: string, last: boolean) => string): string {
  const parts: string[] = [];
  let at = 0;
  for (const span of text.matchAll(CODE)) {
    parts.push(change(text.slice(at, span.index), false), span[0]);
    at = span.index + span[0].length;
  }
  parts.push(change(text.slice(at), true));
  return parts.join("");
}

/**
 * The text without the report's item numbers written into it: a bracketed run of them anywhere,
 * an unclosed one at the end, or a bare one after the last sentence. Only runs whose every number
 * is one of `numbers` go; code spans, versions such as 2.1.346 and indexes such as a[0] stay.
 */
export function withoutItemNumbers(text: string, numbers: ReadonlySet<number>): string {
  const drop = (match: string, run: string) => (known(run, numbers) ? "" : match);
  return outsideCode(text, (prose, last) => {
    const inner = prose.replace(CLOSED, drop);
    return last ? inner.replace(UNCLOSED_TAIL, drop).replace(BARE_TAIL, drop) : inner;
  });
}

const CLOSERS = String.raw`[”’"'」』》〉）)\]】]`;
const WHOLE = new RegExp(`[。！？!?.…](?:${CLOSERS}|\\s*\`[^\`]*\`)*\\s*$`, "u");
// A sentence end: a CJK mark anywhere, an ASCII one only before a space, a closer or the end, so
// the point in 2.1 is not one.
const SENTENCE_END = new RegExp(
  String.raw`(?:[。！？…]|[.!?](?=\s|${CLOSERS}|$))(?:${CLOSERS})*`,
  "gu",
);

/** Whether the text ends as a complete sentence, a closing quote, bracket or code span allowed. */
export function endsWhole(text: string): boolean {
  return WHOLE.test(text);
}

/** The text up to its last complete sentence outside code spans, or null when it has none. */
export function wholeSentences(text: string): string | null {
  const code = [...text.matchAll(CODE)].map((span) => [span.index, span.index + span[0].length]);
  let end = 0;
  for (const mark of text.matchAll(SENTENCE_END)) {
    const at = mark.index;
    if (code.some(([from = 0, to = 0]) => at >= from && at < to)) continue;
    end = at + mark[0].length;
  }
  return end === 0 ? null : text.slice(0, end).trimEnd();
}

const ANY_ITEM = new Set(Array.from({ length: 999 }, (_, at) => at + 1));

export interface ProseFinding {
  readonly section: number;
  readonly paragraph: number;
  readonly check: "unended" | "item_numbers" | "open_code" | "uncited";
}

/**
 * What a reader would see wrong in a written body, paragraph by paragraph: one that stops
 * mid-sentence, holds a run of item numbers, leaves a code span open, or links nothing.
 */
export function proseFindings(body: DigestBody): readonly ProseFinding[] {
  return body.sections.flatMap((section, at) =>
    section.paragraphs.flatMap((paragraph, index) => {
      const where = { section: at + 1, paragraph: index + 1 };
      const checks: ProseFinding["check"][] = [];
      if (!endsWhole(paragraph.text)) checks.push("unended");
      if (withoutItemNumbers(paragraph.text, ANY_ITEM) !== paragraph.text) {
        checks.push("item_numbers");
      }
      if ((paragraph.text.match(/`/gu) ?? []).length % 2 === 1) checks.push("open_code");
      if (paragraph.refs.length === 0) checks.push("uncited");
      return checks.map((check) => ({ ...where, check }));
    }),
  );
}

const PROTECTED = /`[^`\n]*`|https?:\/\/\S+/gu;
const HAN_THEN_LATIN = /(\p{Script=Han})(?=[A-Za-z0-9])/gu;
const LATIN_THEN_HAN = /([A-Za-z0-9%])(?=\p{Script=Han})/gu;
const HAN_END = /\p{Script=Han}$/u;
const HAN_START = /^\p{Script=Han}/u;

/**
 * The text with one space between a Chinese character and a Latin letter, a digit or a code span,
 * as the site's readings and daily briefs write it. Code spans and URLs are left as they are.
 */
export function spacedHan(text: string): string {
  let out = "";
  let at = 0;
  for (const kept of text.matchAll(PROTECTED)) {
    const prose = spaceProse(text.slice(at, kept.index));
    const code = kept[0].startsWith("`");
    out += prose + (code && HAN_END.test(out + prose) ? " " : "") + kept[0];
    at = kept.index + kept[0].length;
    if (code && HAN_START.test(text.slice(at))) out += " ";
  }
  return out + spaceProse(text.slice(at));
}

function spaceProse(prose: string): string {
  return prose.replace(HAN_THEN_LATIN, "$1 ").replace(LATIN_THEN_HAN, "$1 ");
}
