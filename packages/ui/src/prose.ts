import { html } from "./html.ts";
import type { Html } from "./html.ts";

/** A stretch of prose: either as written, or the inside of a code span. */
export interface ProseSpan {
  readonly text: string;
  readonly code: boolean;
}

// A longer span is more likely a stray backtick than code, and the outputs stop at the same length.
// It counts characters, not UTF-16 code units.
const MAX_CODE_LENGTH = 200;
// What ends a line: a span never crosses one.
const LINE_BREAKS = /[\n\r\u2028\u2029]/gu;

function runEnd(text: string, start: number): number {
  let end = start;
  while (text[end] === "`") end++;
  return end;
}

function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

// The code a span holds: one space of padding on both sides is dropped, so a span can start or
// end with a backtick. A span of spaces alone, or one that is too long, is not code.
function codeOf(inside: string): string | null {
  if (inside.trim() === "" || codePoints(inside) > MAX_CODE_LENGTH) return null;
  return inside.length > 2 && inside.startsWith(" ") && inside.endsWith(" ")
    ? inside.slice(1, -1)
    : inside;
}

// Where the line that holds `from` ends.
function lineEnd(text: string, from: number): number {
  LINE_BREAKS.lastIndex = from;
  return LINE_BREAKS.exec(text)?.index ?? text.length;
}

// The start of the run of exactly `length` backticks that closes a span opened before `from` on
// the same line, or -1. Whether the pair is short enough to be code is decided apart from the
// pairing, so a pair that is not code still uses up its closing run. `none` remembers the line
// end up to which no run of a length closes anything, so a line of unpaired runs is read once.
function closing(text: string, from: number, length: number, none: Map<number, number>): number {
  if (from < (none.get(length) ?? 0)) return -1;
  const limit = lineEnd(text, from);
  for (let at = text.indexOf("`", from); at !== -1 && at < limit;) {
    const end = runEnd(text, at);
    if (end - at === length) return at;
    at = text.indexOf("`", end);
  }
  none.set(length, limit);
  return -1;
}

/** A code span's place in a text, backticks included, and the code it holds. */
export interface CodeRange {
  readonly start: number;
  readonly end: number;
  readonly code: string;
}

/**
 * Where the code spans of a text are. A span is a run of backticks closed by a run of the same
 * length, so ``a`b`` holds a backtick, with at most 200 characters between them, all on one line.
 * Pairing comes first and length after: a run pairs with the next run of its length on the same
 * line, and a pair that is blank or too long stays as written whole, so its closing run opens
 * nothing. A lone backtick and a run that never closes stay as written too.
 */
export function codeRanges(text: string): CodeRange[] {
  const ranges: CodeRange[] = [];
  const none = new Map<number, number>();
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf("`", cursor);
    if (open === -1) break;
    const opened = runEnd(text, open);
    const close = closing(text, opened, opened - open, none);
    if (close === -1) {
      cursor = opened;
      continue;
    }
    const end = close + (opened - open);
    const code = codeOf(text.slice(opened, close));
    if (code !== null) ranges.push({ start: open, end, code });
    cursor = end;
  }
  return ranges;
}

/** Prose split into text and code spans, as `codeRanges` finds them. */
export function proseSpans(text: string): ProseSpan[] {
  const spans: ProseSpan[] = [];
  let cursor = 0;
  for (const range of codeRanges(text)) {
    if (range.start > cursor) spans.push({ text: text.slice(cursor, range.start), code: false });
    spans.push({ text: range.code, code: true });
    cursor = range.end;
  }
  if (cursor < text.length) spans.push({ text: text.slice(cursor), code: false });
  return spans;
}

/**
 * Prose for a page, with each code span set in a `<code>` element. Everything, inside a span or
 * out, is escaped as any interpolated string is; no other markup is read.
 */
export function prose(text: string): Html {
  return proseSlice(text, 0, text.length);
}

/**
 * The part of a text between `start` and `end`, set as `prose` sets the whole of it: the spans
 * are those of the whole text, so cutting a text never reads it again. A span the cut falls in
 * stays as written.
 */
export function proseSlice(text: string, start: number, end: number): Html {
  const parts: (Html | string)[] = [];
  let cursor = start;
  for (const range of codeRanges(text)) {
    if (range.start >= end) break;
    if (range.start < cursor || range.end > end) continue;
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    parts.push(html`<code>${range.code}</code>`);
    cursor = range.end;
  }
  if (cursor < end) parts.push(text.slice(cursor, end));
  return html`${parts}`;
}

/** Prose as plain text, for a title or a description: the spans without their backticks. */
export function proseText(text: string): string {
  return proseSpans(text)
    .map((span) => span.text)
    .join("");
}
