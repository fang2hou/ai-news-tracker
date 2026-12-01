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

// Nothing in these is release content, however deeply it is nested.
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
  "button",
  "select",
  "video",
  "audio",
  "canvas",
  "dialog",
  "menu",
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
  "header",
  "main",
  "p",
  "section",
  "summary",
  "table",
  "tr",
]);
const MARKERS: Readonly<Record<string, string>> = { strong: "**", b: "**", em: "*", i: "*" };
const HEADING = /^h([1-6])$/u;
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
 * HTML release notes as Markdown text: headings, paragraphs, nested lists, code, emphasis and
 * line breaks. Links keep their text only: the notes are evidence for a model, and an address
 * in them only invites the model to repeat it. Scripts, styles, buttons, navigation and
 * graphics are dropped.
 */
export function htmlToMarkdown(html: string): string {
  let out = "";
  let cursor = 0;
  let skipDepth = 0;
  let skipName = "";
  let pre = 0;
  const lists: { ordered: boolean; count: number }[] = [];
  const indent = (): string => "  ".repeat(Math.max(0, lists.length - 1));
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
    const heading = HEADING.exec(name);
    if (heading !== null) {
      out += closing ? "\n\n" : `\n\n${"#".repeat(Number(heading[1]))} `;
    } else if (name === "ul" || name === "ol") {
      if (closing) lists.pop();
      else lists.push({ ordered: name === "ol", count: 0 });
      // A nested list continues its item; only the outermost one stands apart as a block.
      if (lists.length === (closing ? 0 : 1)) out += "\n\n";
    } else if (name === "li") {
      if (!closing) {
        const list = lists.at(-1);
        const count = list === undefined ? 0 : (list.count += 1);
        out += `\n${indent()}${list?.ordered === true ? `${count}. ` : "- "}`;
      }
    } else if (name === "br") {
      out += `\n${indent()}`;
    } else if (name === "pre") {
      pre += closing ? -1 : 1;
      out += closing ? "\n```\n\n" : "\n\n```\n";
    } else if (name === "code") {
      if (pre === 0) out += "`";
    } else if (name in MARKERS) {
      out += MARKERS[name] ?? "";
    } else if (BLOCKS.has(name)) {
      out += "\n\n";
    }
  }
  return tidyLines(out);
}

// Outside code blocks, the only indentation that means anything is a nested list item's, and
// the whitespace an element left after a marker or at a line start is noise.
function tidyLines(markdown: string): string {
  let fenced = false;
  return markdown
    .split("\n")
    .map((raw) => {
      const line = raw.replace(/\s+$/u, "");
      if (line.trimStart().startsWith("```")) {
        fenced = !fenced;
        return line.trimStart();
      }
      if (fenced) return line;
      const item = /^( *)((?:#{1,6}|-|\d+\.) )\s*(.*)$/u.exec(line);
      return item === null ? line.trimStart() : `${item[1]}${item[2]}${item[3]}`;
    })
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}
