const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", " "],
  ["quot", '"'],
  ["mdash", "—"],
  ["ndash", "–"],
  ["hellip", "…"],
  ["copy", "©"],
  ["laquo", "«"],
  ["raquo", "»"],
  ["ldquo", "“"],
  ["rdquo", "”"],
  ["lsquo", "‘"],
  ["rsquo", "’"],
]);
const ENTITY = /&(?:#[0-9]+|#x[0-9a-f]+|[a-z]+);/giu;

function entity(match: string): string {
  if (match[1] !== "#") return NAMED_ENTITIES.get(match.slice(1, -1).toLowerCase()) ?? match;
  const hex = match[2]?.toLowerCase() === "x";
  const codePoint = Number.parseInt(match.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
  return codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ? "\u{fffd}"
    : String.fromCodePoint(codePoint);
}

export function decodeEntities(text: string): string {
  return text.replace(ENTITY, entity);
}

// Nothing in these is the piece's text, however deeply it is nested.
const SKIPPED = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "svg",
  "iframe",
  "object",
  "form",
  "nav",
  "aside",
  "footer",
  "header",
  "button",
  "select",
  "video",
  "audio",
  "canvas",
  "dialog",
  "menu",
  "head",
]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta"]);
const BLOCKS = new Set([
  "address",
  "article",
  "blockquote",
  "details",
  "div",
  "dl",
  "dt",
  "dd",
  "figure",
  "figcaption",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "main",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tr",
  "ul",
]);
const TAG = /<(\/?)([a-z][\w:-]*)/iu;

function tagEnd(html: string, start: number): number {
  let quote = "";
  for (let index = start; index < html.length; index++) {
    const char = html[index];
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index + 1;
    }
  }
  return -1;
}

/**
 * HTML as plain text for a model to read: block elements become paragraph breaks, `<br>` a line
 * break, preformatted text keeps its lines, and everything else is its text with entities
 * decoded. Links keep their text only. Scripts, styles, navigation, headers, footers and forms
 * are dropped.
 */
export function htmlToText(html: string): string {
  let out = "";
  let cursor = 0;
  let skipDepth = 0;
  let skipName = "";
  let pre = 0;
  const text = (raw: string): void => {
    if (skipDepth > 0) return;
    const decoded = decodeEntities(raw);
    out += pre > 0 ? decoded : decoded.replace(/\s+/gu, " ");
  };
  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);
    if (open === -1) {
      text(html.slice(cursor));
      break;
    }
    text(html.slice(cursor, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      cursor = end === -1 ? html.length : end + 3;
      continue;
    }
    const tag = TAG.exec(html.slice(open, open + 64));
    const end = tag === null ? -1 : tagEnd(html, open + 1);
    if (tag === null || end === -1) {
      text("<");
      cursor = open + 1;
      continue;
    }
    cursor = end;
    const closing = tag[1] === "/";
    const name = (tag[2] ?? "").toLowerCase();
    if (skipDepth > 0) {
      if (name === skipName && !VOID.has(name)) skipDepth += closing ? -1 : 1;
      continue;
    }
    if (SKIPPED.has(name)) {
      if (!closing && !html.slice(open, end).endsWith("/>")) {
        skipName = name;
        skipDepth = 1;
      }
      continue;
    }
    if (name === "br") out += "\n";
    else if (name === "pre") {
      pre += closing ? -1 : 1;
      out += closing ? `${PRE_END}\n\n` : `\n\n${PRE_START}`;
    } else if (BLOCKS.has(name)) out += "\n\n";
  }
  return tidy(out);
}

// Lines are trimmed, except the indentation of preformatted text, which is code.
const PRE_START = "\u{e000}";
const PRE_END = "\u{e001}";

function tidy(text: string): string {
  let inPre = false;
  return text
    .replace(/[\u{e000}\u{e001}]+(?=[\u{e000}\u{e001}])/gu, (run) => run.at(-1) ?? "")
    .split("\n")
    .map((raw) => {
      const startsPre = raw.startsWith(PRE_START);
      const keepIndent = inPre || startsPre;
      if (raw.includes(PRE_START)) inPre = true;
      if (raw.includes(PRE_END)) inPre = raw.lastIndexOf(PRE_START) > raw.lastIndexOf(PRE_END);
      const line = raw
        .replaceAll(PRE_START, "")
        .replaceAll(PRE_END, "")
        .replace(/[ \t]+$/u, "");
      return keepIndent ? line : line.replace(/^[ \t]+/u, "");
    })
    .join("\n")
    .replace(/^\n+/u, "")
    .replace(/\n{3,}/gu, "\n\n")
    .replace(/\s+$/u, "");
}

function firstElement(html: string, name: string): string | null {
  const open = new RegExp(`<${name}(?:\\s[^>]*)?>`, "iu").exec(html);
  if (open === null) return null;
  const start = open.index + open[0].length;
  const close = html.toLowerCase().lastIndexOf(`</${name}>`);
  return close > start ? html.slice(start, close) : html.slice(start);
}

export interface PageText {
  readonly title: string | null;
  readonly text: string;
}

/**
 * The readable text of a fetched page: its `<title>`, and the text of its `<article>` or, failing
 * that, its `<main>` or `<body>`, so that navigation and boilerplate around the piece take
 * little of the reading's budget.
 */
export function pageText(html: string): PageText {
  const title = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/iu.exec(html)?.[1];
  const body =
    firstElement(html, "article") ?? firstElement(html, "main") ?? firstElement(html, "body");
  return {
    title: title === undefined ? null : htmlToText(title) || null,
    text: htmlToText(body ?? html),
  };
}

const TRACKING_PARAMETER = /^utm_/iu;

/**
 * The address two submissions of one page share: host in lower case, no fragment, no `utm_*`
 * parameters, the rest sorted. Null for anything that is not http(s).
 */
export function canonicalUrl(input: string): string | null {
  const url = URL.parse(input);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  const kept = [...url.searchParams].filter(([name]) => !TRACKING_PARAMETER.test(name));
  kept.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1));
  const search = new URLSearchParams(kept).toString();
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
  return `${url.protocol}//${url.host.toLowerCase()}${path}${search === "" ? "" : `?${search}`}`;
}
