import { html } from "./html.ts";
import type { Html } from "./html.ts";

/** A stretch of prose: either as written, or the inside of a code span. */
export interface ProseSpan {
  readonly text: string;
  readonly code: boolean;
}

// A longer span is more likely a stray backtick than code, and the outputs stop at the same length.
const MAX_CODE_LENGTH = 200;

function runEnd(text: string, start: number): number {
  let end = start;
  while (text[end] === "`") end++;
  return end;
}

// The code a span holds: one space of padding on both sides is dropped, so a span can start or
// end with a backtick, and a span of spaces alone is not code.
function codeOf(inside: string): string | null {
  if (inside.trim() === "") return null;
  return inside.length > 2 && inside.startsWith(" ") && inside.endsWith(" ")
    ? inside.slice(1, -1)
    : inside;
}

// The start of the run of exactly `length` backticks that closes a span opened before `from`, or
// -1 when none does within the span's line and length.
function closing(text: string, from: number, length: number): number {
  const lineEnd = text.indexOf("\n", from);
  const limit = Math.min(from + MAX_CODE_LENGTH, lineEnd === -1 ? text.length : lineEnd);
  for (let at = text.indexOf("`", from); at !== -1 && at <= limit;) {
    const end = runEnd(text, at);
    if (end - at === length) return at;
    at = text.indexOf("`", end);
  }
  return -1;
}

/**
 * Prose split into text and code spans. A span is a run of backticks closed by a run of the same
 * length, so ``a`b`` holds a backtick, with at most 200 characters between them, all on one line.
 * Anything else stays as written: a lone backtick, a run that never closes, an empty or blank
 * span, and a span that crosses a line.
 */
export function proseSpans(text: string): ProseSpan[] {
  const spans: ProseSpan[] = [];
  let plain = "";
  const flush = (): void => {
    if (plain !== "") spans.push({ text: plain, code: false });
    plain = "";
  };
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf("`", cursor);
    if (open === -1) break;
    const opened = runEnd(text, open);
    const close = closing(text, opened, opened - open);
    const code = close === -1 ? null : codeOf(text.slice(opened, close));
    plain += text.slice(cursor, open);
    if (code === null) {
      plain += text.slice(open, opened);
      cursor = opened;
      continue;
    }
    flush();
    spans.push({ text: code, code: true });
    cursor = close + (opened - open);
  }
  plain += text.slice(cursor);
  flush();
  return spans;
}

/**
 * Prose for a page, with each code span set in a `<code>` element. Everything, inside a span or
 * out, is escaped as any interpolated string is; no other markup is read.
 */
export function prose(text: string): Html {
  return html`${proseSpans(text).map((span) => (span.code ? html`<code>${span.text}</code>` : span.text))}`;
}

/** Prose as plain text, for a title or a description: the spans without their backticks. */
export function proseText(text: string): string {
  return proseSpans(text)
    .map((span) => span.text)
    .join("");
}
