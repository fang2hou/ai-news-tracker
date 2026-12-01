// Text clean-up and escaping for Discord. Every length here is in UTF-16 code units, which is
// never less than the number of characters Discord counts, so a value measured here also fits
// there.

const ELLIPSIS = "…";
const ZWSP = "\u200b";

// Inline code is the one piece of markup the writing allows, so a balanced pair passes through.
const CODE_SPAN = /`([^`\n]{1,200})`/gu;
const MARKUP = /[\\*_~`|[\]<>#]/u;

// A cut never falls inside a grapheme, so an emoji sequence or a flag is kept or dropped whole.
const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

function graphemes(text: string): string[] {
  return Array.from(GRAPHEMES.segment(text), (part) => part.segment);
}

export function withoutCodeMarks(input: string): string {
  return input.replace(CODE_SPAN, "$1");
}

// One line: whitespace collapsed, control and bidirectional formatting characters removed.
export function plainText(input: string): string {
  return input
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
    .trim();
}

// Every link a card carries comes from a field the program owns, so an address in document text
// is broken with a zero-width space to keep the client from linking it.
function unlinked(input: string): string {
  return input.replace(/https?:\/\/|www\./giu, (prefix) => `${prefix[0]}${ZWSP}${prefix.slice(1)}`);
}

// A zero-width space after `@` stops `@everyone`, `@here` and any name from forming a mention.
function unmentioned(input: string): string {
  return input.replaceAll("@", `@${ZWSP}`);
}

// Appends tokens whole, so a cut never splits an escape or a surrogate pair, and ends a cut text
// with an ellipsis. The result is at most `limit` long.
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
  const tokens: string[] = [];
  const escape = (plain: string): void => {
    for (const character of graphemes(plain)) {
      if (character === "@") tokens.push(`@${ZWSP}`);
      else if (MARKUP.test(character)) tokens.push(`\\${character}`);
      else tokens.push(character);
    }
  };
  let cursor = 0;
  for (const span of text.matchAll(CODE_SPAN)) {
    escape(text.slice(cursor, span.index));
    tokens.push(span[0]);
    cursor = span.index + span[0].length;
  }
  escape(text.slice(cursor));
  return tokens;
}

function markdownTokens(input: string): string[] {
  const text = unlinked(plainText(input)).replace(
    /^([-+*]|\d+[.)])(?= )/u,
    (marker) => `${marker}${ZWSP}`,
  );
  return escapedTokens(text);
}

// Document text for a place that renders markdown: one line, every markup character escaped
// except a balanced code span, no mention and no address the client would link. A leading list
// marker is broken so the text cannot start a list where it is placed at the start of a line.
export function markdownText(input: string, limit: number): string {
  return fit(markdownTokens(input), limit);
}

// Several lines, each escaped as `markdownText`, at most `limit` long in total.
export function markdownLines(input: string, limit: number): string {
  const lines = input
    .split(/\r?\n/u)
    .map(markdownTokens)
    .filter((tokens) => tokens.length > 0);
  return fit(
    lines.flatMap((tokens, index) => (index === 0 ? tokens : ["\n", ...tokens])),
    limit,
  );
}

// Text for a place that renders no markdown (an author name, a footer): cleaned and cut, with no
// mention and no address, and nothing escaped because an escape would show.
export function plainLine(input: string, limit: number): string {
  return fit(graphemes(unmentioned(unlinked(plainText(input)))), limit);
}

export function truncate(input: string, limit: number): string {
  return fit(graphemes(input), limit);
}
