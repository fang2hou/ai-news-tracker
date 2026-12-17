import { ELLIPSIS, clipTokens } from "./clip.ts";
import { endsInAbbreviation, endsSentence } from "./sentence-end.ts";
import { URL_IN_TEXT_SOURCE, trimAddress } from "./public-link.ts";

// The words a model puts in front of a citation it appends to prose, in every locale a
// deployment can write in. Matching is case-insensitive.
const CITATION_PREFIXES = [
  "source",
  "sources",
  "citation",
  "citations",
  "quote",
  "ref",
  "refs",
  "reference",
  "references",
  "引用",
  "引证",
  "来源",
  "出处",
  "参考",
  "资料",
  "参考资料",
  "出處",
  "來源",
  "參考",
  "引証",
  "出典",
  "資料",
  "ソース",
  "参照",
  "引用元",
  "出典元",
  "参考文献",
  "情報源",
];

const escaped = CITATION_PREFIXES.toSorted((a, b) => b.length - a.length)
  .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
  .join("|");
// The marker and everything after it goes, which is where an appended citation always lands.
const CITATION_TAIL = new RegExp(
  String.raw`[\s(（【[]*(?<![\p{L}\p{N}_])(?:${escaped})\s*[:：].*$`,
  "iu",
);
// A footnote marker: [1], [^2], [citation:3], 【4】. A bracket right after a word is an index
// in code, as in a[0], and is left alone.
const MARKER =
  /(?:(?<=^|[\s。，、；：！？.,;:!?)\]])\[\s*(?:\^|cit(?:ation)?\s*[:：]?\s*|ref\s*[:：]?\s*)?\d{1,3}\s*\]|【\s*\d{1,3}\s*】)/giu;
// A string field that ends in the JSON punctuation which should have closed it, or that holds
// only the name of the next schema field, is a structured-output slip rather than prose.
const JSON_TAIL = /\s*["']?\s*[{}[\]]+[\s,.;:{}[\]"']*$/u;
// A bracketed number that ends the text, as in 上限 [30] or a[0], closes its own bracket.
const NUMBER_TAIL = /\[\s*\d{1,3}(?:\s*[,，、;；]?\s*\d{1,3})*\s*\][\s.。!?！？]*$/u;
const SCHEMA_TOKEN = /^[a-z][a-z\d]*(?:_[a-z\d]+)*$/u;
const HAS_WORD = /[\p{L}\p{N}]/u;

const BARE_URL = new RegExp(String.raw`(<\s*)?(${URL_IN_TEXT_SOURCE})(\s*>)?`, "giu");
const SPACE_BEFORE_PUNCTUATION = /\s+(?=[,.;:!?，。、；：！？)\]）】]|$)/gu;
const MARKDOWN_IMAGE = /!\[([^\]\n]*)\]\([^)\n]*\)/gu;
const MARKDOWN_LINK = /\[([^\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/gu;
const REFERENCE_LINK = /\[([^\]\n]+)\]\[[^\]\n]*\]/gu;
// Discord and Slack mention syntax: <@id>, <@!id>, <@&role>, <#channel>, <!here>, <!subteam^id>.
const MENTION_TAG = /<(?:@[!&]?|#|!)[^<>\s]*>/gu;
const BROADCAST = /@(everyone|here|channel)\b/giu;
const HTML_TAG = /<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/giu;
const EMPTY_BRACKETS = /[([（【]\s*[)\]）】]/gu;
const LINE_MARKUP = /^\s*(?:#{1,6}\s+|>\s?|(?:[-*+•]|\d{1,3}[.)])\s+)+/u;
const STRONG = /(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/gu;
const EMPHASIS = /(?<![\p{L}\p{N}*_\\])([*_])(?=\S)([^*_\n]+?)(?<=\S)\1(?![\p{L}\p{N}*_])/gu;
const MARKUP_RUN = /\*{2,}|_{2,}|~{2,}|^#{1,6}(?=\s|$)/gu;
const FENCE = /^\s*(?:```|~~~).*$/gmu;
// A balanced inline code span: the prompts ask for one around identifiers and commands, and
// the outputs render it. One that holds an address is prose like the rest.
const CODE_SPAN = /`([^`\n]{1,200})`/gu;
const URL_PROBE = new RegExp(URL_IN_TEXT_SOURCE, "iu");
// Control characters, zero-width spaces, bidirectional controls and the private-use pair that
// marks a protected code span; ZWJ stays for emoji.
const INVISIBLE =
  /[\p{Cc}\ue000\ue001\u061c\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;
const SLOT = /\ue000(\d+)\ue001/gu;

// A model that loses its place repeats a short phrase until it runs out of room. Real writing
// of this length barely repeats an eight-character window.
const WINDOW = 8;
const MIN_LENGTH = 80;
const MIN_VARIETY = 0.75;

function degenerate(text: string): boolean {
  const total = text.length - WINDOW + 1;
  if (text.length < MIN_LENGTH || total <= 0) return false;
  const windows = new Set<string>();
  for (let index = 0; index < total; index++) windows.add(text.slice(index, index + WINDOW));
  return windows.size / total < MIN_VARIETY;
}

// An address goes; the sentence punctuation the address pattern swallowed stays.
function withoutAddress(
  _match: string,
  open: string | undefined,
  url: string,
  close: string | undefined,
): string {
  return open !== undefined && close !== undefined
    ? ""
    : url.slice(trimAddress(url).length) + (close ?? "");
}

function cleanProse(prose: string, keepFootnotes: boolean): string {
  return prose
    .split("\n")
    .map((line) =>
      line
        .replace(LINE_MARKUP, "")
        .replace(MARKDOWN_IMAGE, "$1")
        .replace(MARKDOWN_LINK, "$1")
        .replace(REFERENCE_LINK, "$1")
        .replace(MENTION_TAG, "")
        .replace(BROADCAST, "$1")
        .replace(HTML_TAG, "")
        .replace(MARKER, keepFootnotes ? "$&" : "")
        .replace(BARE_URL, withoutAddress)
        .replace(EMPTY_BRACKETS, "")
        .replace(STRONG, "$2")
        .replace(EMPHASIS, "$2")
        .replace(MARKUP_RUN, ""),
    )
    .join(" ");
}

/**
 * Model prose made safe to store in a document: one line of plain text with no URL, no
 * markdown or HTML link, no image, no heading, list, quote or emphasis markup, no platform
 * mention, no citation marker or appended citation, and no invisible or bidirectional control
 * characters. Balanced inline code spans are kept. Returns null when nothing readable is left,
 * when the text is only a schema field name, or when it is a degenerate repetition. Given `fit`,
 * the text is then held to its length as `fitSentences` does. A caller that judges bracketed
 * numbers itself, as the weekly report does with its item numbers, sets `keepFootnotes` so that
 * [1] or 【1】 reaches it as written, at the end of the text too.
 */
export function cleanModelText(
  input: string,
  fit?: SentenceFit,
  options: CleanOptions = {},
): string | null {
  const spans: string[] = [];
  const protectedText = input
    .replace(INVISIBLE, (char) => (char === "\n" || char === "\t" ? char : " "))
    .replace(/\r\n?/gu, "\n")
    .replace(FENCE, "")
    .replace(CODE_SPAN, (span: string, inner: string) => {
      if (URL_PROBE.test(inner) || inner.trim() === "") return inner;
      spans.push(span);
      return `\ue000${spans.length - 1}\ue001`;
    });
  const keepFootnotes = options.keepFootnotes === true;
  const text = cleanProse(protectedText, keepFootnotes)
    .replace(/`/gu, "")
    .replace(JSON_TAIL, (tail: string, _at: number, whole: string) =>
      keepFootnotes && NUMBER_TAIL.test(whole) ? tail : "",
    )
    .replace(CITATION_TAIL, "")
    .replace(/\s+/gu, " ")
    .replace(SPACE_BEFORE_PUNCTUATION, "")
    .replace(SLOT, (_slot, index: string) => spans[Number(index)] ?? "")
    .trim();
  if (!HAS_WORD.test(text) || SCHEMA_TOKEN.test(text) || degenerate(text)) return null;
  return fit === undefined ? text : fitSentences(text, fit.limit, fit.locale);
}

export interface CleanOptions {
  readonly keepFootnotes?: boolean;
}

export interface SentenceFit {
  // In code points, as a zod string bound counts them.
  readonly limit: number;
  readonly locale: string;
}

function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

const sentenceSegmenters = new Map<string, Intl.Segmenter>();
const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

// The text's sentences, never split inside a balanced code span: `a. b` is code, not two
// sentences.
function sentences(text: string, locale: string): string[] {
  let segmenter = sentenceSegmenters.get(locale);
  if (segmenter === undefined) {
    segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
    sentenceSegmenters.set(locale, segmenter);
  }
  const spans = Array.from(text.matchAll(CODE_SPAN), (span) => ({
    start: span.index,
    end: span.index + span[0].length,
  }));
  const inSpan = (at: number) => spans.some((span) => span.start < at && at < span.end);
  const out: string[] = [];
  let start = 0;
  for (const { index, segment } of segmenter.segment(text)) {
    const end = index + segment.length;
    if (end < text.length && (inSpan(end) || endsInAbbreviation(text.slice(start, end)))) continue;
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

// Graphemes, with each balanced code span one token, so a cut keeps or drops a span whole.
function tokens(text: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  const graphemes = (plain: string) => {
    for (const { segment } of GRAPHEMES.segment(plain)) out.push(segment);
  };
  for (const span of text.matchAll(CODE_SPAN)) {
    graphemes(text.slice(cursor, span.index));
    out.push(span[0]);
    cursor = span.index + span[0].length;
  }
  graphemes(text.slice(cursor));
  return out;
}

/**
 * The longest run of whole leading sentences that fits in `limit` code points, so a text that
 * runs long loses its last sentences rather than ending mid-clause. A balanced code span is never
 * split. When even the first sentence is longer than `limit`, a complete one is kept whole, since
 * it reads better than a cut one; one with no end of its own (a fragment a length bound cut off)
 * is cut at its last space or clause mark within `limit` and ends with an ellipsis. A period
 * after a title or an initial ("Dr. Smith") does not end a sentence.
 */
export function fitSentences(text: string, limit: number, locale: string): string {
  if (codePoints(text) <= limit) return text;
  const all = sentences(text, locale);
  let kept = "";
  for (const sentence of all) {
    const next = kept + sentence;
    if (codePoints(next.trimEnd()) > limit) break;
    kept = next;
  }
  if (kept.trim() !== "") return kept.trim();
  const first = (all[0] ?? text).trim();
  if (endsSentence(first)) return first;
  const parts = tokens(first);
  const clip = clipTokens(parts, limit, codePoints);
  // Only a code span longer than `limit` can leave nothing that fits: keep the command whole,
  // and drop the unfinished words after it.
  if (clip.count === 0) return `${parts[0] ?? ""}${ELLIPSIS}`;
  const cut = parts.slice(0, clip.count).join("");
  return clip.ellipsis ? `${cut}${ELLIPSIS}` : cut;
}
