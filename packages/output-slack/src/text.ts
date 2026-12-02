// Text clean-up and escaping for Slack's mrkdwn. Every length here is in UTF-16 code units after
// escaping, which is never less than the number of characters Slack counts.

import type { RichText } from "./limits.ts";

const ELLIPSIS = "…";
const ZWSP = "​";

// Slack requires these three as entities in text, so text cannot open a link, a mention or a
// date. Each entity is one token, so a cut never splits it.
const ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
// mrkdwn has no escape character, so a zero-width space before a formatting mark keeps it from
// opening bold, italic, strike or code.
const MARKS = /[*_~`]/u;

const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

function graphemes(text: string): string[] {
  return Array.from(GRAPHEMES.segment(text), (part) => part.segment);
}

// One line: whitespace collapsed, control and bidirectional formatting characters removed.
export function plainText(input: string): string {
  return input
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
    .trim();
}

// Every link a message carries comes from a field the program owns, so an address in document
// text is broken with a zero-width space to keep the client from linking it.
function unlinked(input: string): string {
  return input.replace(/https?:\/\/|www\./giu, (prefix) => `${prefix[0]}${ZWSP}${prefix.slice(1)}`);
}

// Appends tokens whole and ends a cut text with an ellipsis. The result is at most `limit` long.
function fit(tokens: readonly string[], limit: number): string {
  const full = tokens.join("");
  if (full.length <= limit) return full;
  let out = "";
  for (const token of tokens) {
    if (out.length + token.length > limit - ELLIPSIS.length) break;
    out += token;
  }
  out = out.trimEnd();
  return out === "" ? "" : `${out}${ELLIPSIS}`;
}

function escapedTokens(text: string): string[] {
  return graphemes(text).map((character) => {
    const entity = ENTITIES[character];
    if (entity !== undefined) return entity;
    // `@here`, `@channel` and `@everyone` typed as text never become mentions.
    if (character === "@") return `@${ZWSP}`;
    if (MARKS.test(character)) return `${ZWSP}${character}`;
    return character;
  });
}

function mrkdwnTokens(input: string): string[] {
  return escapedTokens(unlinked(plainText(input)));
}

// Document text for a mrkdwn object: one line, the three entities escaped, every formatting mark
// broken, no mention and no address the client would link.
export function mrkdwnText(input: string, limit: number): string {
  return fit(mrkdwnTokens(input), limit);
}

// Several lines, each cleaned as `mrkdwnText`, at most `limit` long in total.
export function mrkdwnLines(input: string, limit: number): string {
  const lines = input
    .split(/\r?\n/u)
    .map(mrkdwnTokens)
    .filter((tokens) => tokens.length > 0);
  return fit(
    lines.flatMap((tokens, index) => (index === 0 ? tokens : ["\n", ...tokens])),
    limit,
  );
}

// Inline code is the one piece of markup the writing allows, so a balanced pair becomes a code
// element.
const CODE_SPAN = /`([^`\n]{1,200})`/gu;

interface RichToken {
  readonly text: string;
  readonly code: boolean;
}

/**
 * Document text as rich text elements: one line, cleaned like `mrkdwnText`, with each balanced
 * code span as a code element, at most `limit` long in total. Rich text is shown as written, so
 * nothing is escaped; mentions and addresses are still broken, in case a client links them.
 */
export function richText(input: string, limit: number, bold = false): RichText[] {
  const text = unlinked(plainText(input)).replaceAll("@", `@${ZWSP}`);
  const tokens: RichToken[] = [];
  let cursor = 0;
  for (const span of text.matchAll(CODE_SPAN)) {
    for (const one of graphemes(text.slice(cursor, span.index)))
      tokens.push({ text: one, code: false });
    tokens.push({ text: span[1] ?? "", code: true });
    cursor = span.index + span[0].length;
  }
  for (const one of graphemes(text.slice(cursor))) tokens.push({ text: one, code: false });

  let kept = tokens;
  const total = tokens.reduce((sum, one) => sum + one.text.length, 0);
  if (total > limit) {
    kept = [];
    let length = 0;
    for (const token of tokens) {
      if (length + token.text.length > limit - ELLIPSIS.length) break;
      kept.push(token);
      length += token.text.length;
    }
    while (kept.at(-1)?.text.trim() === "") kept.pop();
    if (kept.length === 0) return [];
    kept.push({ text: ELLIPSIS, code: false });
  }

  const elements: RichText[] = [];
  for (const token of kept) {
    const last = elements.at(-1);
    const code = last?.style?.code === true;
    if (last !== undefined && code === token.code) {
      elements[elements.length - 1] = { ...last, text: `${last.text}${token.text}` };
      continue;
    }
    const style = token.code ? { code: true as const } : bold ? { bold: true as const } : undefined;
    elements.push({ type: "text", text: token.text, ...(style === undefined ? {} : { style }) });
  }
  return elements.filter((one) => one.text !== "");
}

// Text for a place that renders no markup (a container's header, a button): cleaned and cut, with
// no mention and no address, and nothing escaped because an escape would show.
export function plainLine(input: string, limit: number): string {
  const tokens = graphemes(unlinked(plainText(input)).replaceAll("@", `@${ZWSP}`));
  return fit(tokens, limit);
}
