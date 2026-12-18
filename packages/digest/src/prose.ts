import type { DigestBody } from "@tracker/engine";

// Checks and repairs of a model's paragraph text that need the report's own knowledge: which
// numbers are its items, and where a sentence ends.

const CODE = /`[^`\n]*`/gu;
const RUN = String.raw`\d{1,3}(?:\s*[,，、;；]?\s*\d{1,3})*`;
const OPEN = "[（(［[【]";
const CLOSE = "[）)］\\]】]";
// A bracket right after an ASCII word is an index, as in a[0], never a citation.
const CITE = String.raw`(?<![A-Za-z0-9_])${OPEN}\s*${RUN}\s*${CLOSE}`;
const UNCLOSED = String.raw`\s*(?<![A-Za-z0-9_])${OPEN}\s*(${RUN})\s*[,，、;；]?\s*`;
const END_MARK = String.raw`(?:[。！？!?]|\.(?!\d))`;
// An unclosed run is never a value, so it goes where a citation goes: before an end mark or at the end.
const UNCLOSED_BEFORE_END = new RegExp(`${UNCLOSED}(?=${END_MARK})`, "gu");
const UNCLOSED_TAIL = new RegExp(`${UNCLOSED}$`, "u");
// A closed run where a citation goes may still be a value, such as [2, 5] at the end of a sentence.
const CLOSED_BEFORE_MARK = new RegExp(String.raw`${CITE}(?=\s*(?:[，,；;]|${END_MARK}))`, "gu");
const CLOSED_TAIL = new RegExp(String.raw`${CITE}\s*$`, "u");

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
 * The text without the report's item numbers left unclosed where a citation goes, before a
 * sentence's end mark or at the end of the text: unbalanced brackets are never a value. Only runs
 * whose every number is one of `numbers` go; nothing else is removed for looking like an item
 * number, so a closed run, a bare number, a code span, a version or an index such as a[0] stays.
 */
export function withoutItemNumbers(text: string, numbers: ReadonlySet<number>): string {
  const drop = (match: string) => (known(match, numbers) ? "" : match);
  return outsideCode(text, (prose, last) => {
    const inner = prose.replace(UNCLOSED_BEFORE_END, drop);
    return last ? inner.replace(UNCLOSED_TAIL, drop) : inner;
  });
}

/**
 * Whether a closed bracketed run of the report's item numbers sits where a citation goes, outside
 * code: before a sentence's end mark or a clause break, or at the end of the text.
 */
export function strayItemNumbers(text: string, numbers: ReadonlySet<number>): boolean {
  let found = false;
  outsideCode(text, (prose, last) => {
    for (const run of prose.matchAll(CLOSED_BEFORE_MARK)) found ||= known(run[0], numbers);
    const tail = last ? CLOSED_TAIL.exec(prose) : null;
    if (tail !== null) found ||= known(tail[0], numbers);
    return prose;
  });
  return found;
}

const CLOSERS = String.raw`[”’"'」』》〉）)\]】]`;
const WHOLE = new RegExp(`[。！？!?.…](?:${CLOSERS}|\\s*\`[^\`]*\`)*\\s*$`, "u");
// A sentence end: a CJK mark anywhere, an ASCII one only before a space, a closer or the end, so
// the point in 2.1 is not one, and never a period before a number, as in Ver. 12 or Fig. 2.
const SENTENCE_END = new RegExp(
  String.raw`(?:[。！？…]|[!?](?=\s|${CLOSERS}|$)|\.(?!\s*\d)(?=\s|${CLOSERS}|$))(?:${CLOSERS})*`,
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
      if (
        withoutItemNumbers(paragraph.text, ANY_ITEM) !== paragraph.text ||
        strayItemNumbers(paragraph.text, ANY_ITEM)
      ) {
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

const CURLY = /[“”„‟]|[‘’‚‛]/gu;
const CORNER = /[「」『』]/gu;

/**
 * The text with each code span brought back to the spelling its original uses, as a reader would
 * type it. A span found verbatim in one of `originals` stays as written. Otherwise its curly quotes
 * become straight, and its corner brackets become straight double quotes only when that spelling is
 * found in one of `originals`, since a corner bracket can also be part of a value. Prose outside
 * code spans keeps its own quotes and brackets.
 */
export function straightCode(text: string, originals: readonly string[] = []): string {
  const found = (code: string) => originals.some((original) => original.includes(code));
  return text.replace(CODE, (span) => {
    const code = span.slice(1, -1);
    if (found(code)) return span;
    const straight = code.replace(CURLY, (quote) => ("“”„‟".includes(quote) ? '"' : "'"));
    const unbracketed = straight.replace(CORNER, '"');
    return `\`${unbracketed !== straight && found(unbracketed) ? unbracketed : straight}\``;
  });
}

/**
 * The text cut to at most `max` UTF-16 code units at the last character boundary inside it,
 * never inside a code span or a surrogate pair, with no trailing space.
 */
export function fitted(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const unit = text.charCodeAt(end - 1);
  if (unit >= 0xd800 && unit <= 0xdbff) end -= 1;
  for (const span of text.matchAll(CODE)) {
    if (span.index < end && end < span.index + span[0].length) end = span.index;
  }
  return text.slice(0, end).trimEnd();
}
