// Text clean-up and escaping for Slack's mrkdwn. Every length here is in UTF-16 code units after
// escaping, which is never less than the number of characters Slack counts.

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
