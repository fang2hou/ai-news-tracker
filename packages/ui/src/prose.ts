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
const LINE_BREAK = /[\n\r\u2028\u2029]/u;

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

// A run of backticks, and the line it is on.
interface Run {
  readonly start: number;
  readonly end: number;
  readonly line: number;
}

// Every run in the text, with line numbers that rise at each line break between two runs. One pass
// over the text, each stretch read once.
function runsOf(text: string): Run[] {
  const runs: Run[] = [];
  let line = 0;
  let from = 0;
  for (let at = text.indexOf("`"); at !== -1; at = text.indexOf("`", from)) {
    if (LINE_BREAK.test(text.slice(from, at))) line++;
    from = runEnd(text, at);
    runs.push({ start: at, end: from, line });
  }
  return runs;
}

// For each run, the next run of the same length on its line, or -1. Read from the right with the
// latest run of each length, so each run is looked at once however far apart a pair is.
function nextSame(runs: readonly Run[]): number[] {
  const next: number[] = Array.from({ length: runs.length }, () => -1);
  let latest = new Map<number, number>();
  let line = -1;
  for (let at = runs.length - 1; at >= 0; at--) {
    const run = runs[at];
    if (run === undefined) continue;
    if (run.line !== line) {
      latest = new Map();
      line = run.line;
    }
    const length = run.end - run.start;
    next[at] = latest.get(length) ?? -1;
    latest.set(length, at);
  }
  return next;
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
  const runs = runsOf(text);
  const next = nextSame(runs);
  const ranges: CodeRange[] = [];
  for (let at = 0; at < runs.length; at++) {
    const open = runs[at];
    const closeAt = next[at] ?? -1;
    const close = runs[closeAt];
    if (open === undefined || close === undefined) continue;
    const code = codeOf(text.slice(open.end, close.start));
    if (code !== null) ranges.push({ start: open.start, end: close.end, code });
    at = closeAt;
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
 * The part of a text between `start` and `end`, which are clamped to the text (a negative offset
 * is the start, not a count from the end), set as `prose` sets the whole of it: the spans
 * are those of the whole text, so cutting a text never reads it again. A span the cut falls in
 * stays as written.
 */
export function proseSlice(text: string, start = 0, end = text.length): Html {
  const from = Math.min(Math.max(start, 0), text.length);
  const to = Math.min(Math.max(end, from), text.length);
  const parts: (Html | string)[] = [];
  let cursor = from;
  for (const range of codeRanges(text)) {
    if (range.start >= to) break;
    if (range.start < cursor || range.end > to) continue;
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    parts.push(html`<code>${range.code}</code>`);
    cursor = range.end;
  }
  if (cursor < to) parts.push(text.slice(cursor, to));
  return html`${parts}`;
}

/** Prose as plain text, for a title or a description: the spans without their backticks. */
export function proseText(text: string): string {
  return proseSpans(text)
    .map((span) => span.text)
    .join("");
}
