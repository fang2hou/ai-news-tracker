// Scripts written without spaces between words; the space a line wrap leaves between two of
// these characters is dropped. Hangul is space-delimited, so it is only exempt from the
// whole-word check below.
const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}`;
const UNSPACED_GAP = new RegExp(`(?<=[${UNSPACED}]) (?=[${UNSPACED}])`, "gu");
const BOUNDARY_EXEMPT = new RegExp(`^[${UNSPACED}\\p{Script=Hangul}]$`, "u");
const LIST_MARKER = /^[ \t]*[-*+][ \t]+/gmu;
// `*` and `_` are kept only directly between two letters or digits (`2*3`, `snake_case`);
// anywhere else they are emphasis or decoration (`**Note:**`, `_private`). Han, kana and Hangul
// do not count as letters here, because emphasis hugs them (`これは**重要**です`).
const SPACED_ALNUM = new RegExp(`^(?![${UNSPACED}\\p{Script=Hangul}])[\\p{L}\\p{N}]$`, "u");
const EMPHASIS_RUN = /[*_]+/gu;
// Markdown pages escape punctuation (`REVIEW\.md`); a quote of the rendered text has no backslash.
const MARKDOWN_ESCAPE = /\\(?=[!-/:-@[-`{-~])/gu;
const DASH_RUN = /(?<=^|\s)-+(?=\s|$)/gu;
// `!` that negates (directly before a letter, digit or `(`) stays; any other is punctuation.
const SENTENCE_BANG = /!(?![\p{L}\p{N}(])/gu;
// A number with its sign and separators, a word with a negating `!`, or one meaningful symbol.
const TOKEN =
  /(?<![\p{L}\p{N}])[-+]?\p{N}+(?:[.,]\p{N}+)*|!?[\p{L}\p{M}\p{N}]+|[\p{S}%&#@/\\*_!-]/gu;

function charAt(text: string, index: number): string {
  const code = text.codePointAt(index);
  return code === undefined ? "" : String.fromCodePoint(code);
}

// The character that ends before `offset`, stepping over a surrogate pair.
function charBefore(text: string, offset: number): string {
  const low = text.charCodeAt(offset - 1);
  return charAt(text, low >= 0xdc00 && low <= 0xdfff ? offset - 2 : offset - 1);
}

function keepBetweenAlnum(run: string, offset: number, text: string): string {
  const between =
    SPACED_ALNUM.test(charBefore(text, offset)) &&
    SPACED_ALNUM.test(charAt(text, offset + run.length));
  return between ? run : "";
}

/**
 * Reduces text to its words and meaningful symbols, so formatting cannot decide a match while
 * wording and meaning still do. NFKC, invisible format characters dropped, case folded, dash
 * variants unified to `-`, quote marks, markdown escapes, list markers, backticks and emphasis
 * removed, `!=` unified with `≠`, a free-standing dash run and a hyphen between letters read as
 * a space, and a sentence-ending `!` as a space. Tokens join with single spaces; the space between two
 * Han or kana characters is removed.
 */
export function normalizeForMatch(text: string): string {
  const cleaned = text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/gu, "-")
    .replace(/['"\u2018-\u201f]/gu, "")
    .replace(MARKDOWN_ESCAPE, "")
    .replace(/!=/gu, "≠")
    .replace(LIST_MARKER, "")
    .replace(/`/gu, "")
    .replace(EMPHASIS_RUN, keepBetweenAlnum)
    .replace(DASH_RUN, " ")
    .replace(/(?<=\p{L})-(?=\p{L})/gu, " ")
    .replace(SENTENCE_BANG, " ");
  return (cleaned.match(TOKEN) ?? []).join(" ").replace(UNSPACED_GAP, "");
}

function isBoundary(edge: string, neighbor: string): boolean {
  return (
    neighbor === "" ||
    neighbor === " " ||
    BOUNDARY_EXEMPT.test(edge) ||
    BOUNDARY_EXEMPT.test(neighbor)
  );
}

/**
 * Whether normalized `needle` occurs in normalized `haystack` without starting or ending inside
 * a token, so "cat" does not match "concatenate" and "20" does not match "3.20". Edges in
 * unspaced scripts and Hangul need no boundary.
 */
export function containsWords(haystack: string, needle: string): boolean {
  const first = needle.charAt(0);
  const last = needle.charAt(needle.length - 1);
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    if (
      isBoundary(first, haystack.charAt(at - 1)) &&
      isBoundary(last, haystack.charAt(at + needle.length))
    ) {
      return true;
    }
  }
  return false;
}

/** Whether a quote's words appear, in order and formatting aside, in the evidence. */
export function quoteAppearsIn(quote: string, evidence: string): boolean {
  const needle = normalizeForMatch(quote);
  return needle !== "" && containsWords(normalizeForMatch(evidence), needle);
}
