import { AppError } from "@tracker/kernel";

import { decodeEntities, htmlToMarkdown } from "./html.ts";
import type { Parser, Release } from "./release.ts";

// The posts embed images and videos as a paragraph of escaped `<figure>` markup, which would
// reach the notes as literal tags and addresses.
const MEDIA = /<p>\s*&lt;figure(?:&gt;|\s)[\s\S]*?&lt;\/figure&gt;\s*<\/p>/gu;
const LINK = /^https:\/\/cursor\.com\/changelog\/([\w-]+)$/u;
const COMMENT_OR_CDATA = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/gu;
const TAG =
  /<\/([A-Za-z][\w:.-]*)\s*>|<([A-Za-z][\w:.-]*)((?:\s(?:[^<>"'/]|\/(?!>)|"[^<"]*"|'[^<']*')*)?)(\/?)>|<\?[\s\S]*?\?>/gu;
const PLACEHOLDER = /^\uE000(\d+)\uE000$/u;
const RFC_822 =
  /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2})(?::(\d{2}))? (?:GMT|UT|Z|([+-])([01]\d|2[0-3])([0-5]\d))$/u;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function incomplete(marker: string): AppError {
  return new AppError("invalid_response", "A Cursor changelog entry is incomplete", {
    details: { marker },
  });
}

function unreadable(reason: string): AppError {
  return new AppError("invalid_response", `The Cursor changelog feed is ${reason}`);
}

// An RFC 822 date as a timestamp, or NaN when it is not one or names a day that does not exist:
// `Date` would roll 31 Feb over into March.
function feedDate(text: string): number {
  const match = RFC_822.exec(text);
  if (match === null) return Number.NaN;
  const [, day, month, year, hour, minute, second, sign, offsetHour, offsetMinute] = match;
  const parts = [Number(year), MONTHS.indexOf(month ?? ""), Number(day)] as const;
  const time = [Number(hour), Number(minute), Number(second ?? 0)] as const;
  const at = new Date(Date.UTC(...parts, ...time));
  const exact =
    at.getUTCFullYear() === parts[0] &&
    at.getUTCMonth() === parts[1] &&
    at.getUTCDate() === parts[2] &&
    at.getUTCHours() === time[0] &&
    at.getUTCMinutes() === time[1] &&
    at.getUTCSeconds() === time[2];
  if (!exact) return Number.NaN;
  const offset = (Number(offsetHour ?? 0) * 60 + Number(offsetMinute ?? 0)) * 60_000;
  return at.getTime() - (sign === "-" ? -offset : offset);
}

/**
 * The feed with its CDATA sections lifted out (their text is the posts' HTML, which may hold
 * anything), its comments removed, and its markup checked: every element closes in order, the
 * document has one `rss` root, and posts sit directly in its `channel`. Whatever is left between
 * the tags is the feed's own escaped text.
 */
function skeleton(text: string): {
  readonly items: readonly string[];
  readonly sections: readonly string[];
} {
  // A private-use character stands in for each lifted section, so the feed may not use it.
  if (text.includes("\uE000")) throw unreadable("not RSS");
  const sections: string[] = [];
  // One left-to-right pass, so a comment ignores a CDATA opener inside it and a CDATA section
  // ignores a comment opener inside it.
  const lifted = text.replace(COMMENT_OR_CDATA, (_, content: string | undefined) =>
    content === undefined ? "" : `\uE000${sections.push(content) - 1}\uE000`,
  );
  if (/<!\[CDATA\[|<!--/u.test(lifted)) throw unreadable("cut short");
  const stack: string[] = [];
  // The posts are cut out here, by the same tags the checks accept, so the two cannot differ.
  const items: string[] = [];
  let itemStart = 0;
  let roots = 0;
  let end = 0;
  for (const tag of lifted.matchAll(TAG)) {
    if (lifted.slice(end, tag.index).includes("<")) throw unreadable("malformed");
    end = tag.index + tag[0].length;
    const [, closed, name, attributes, selfClosing] = tag;
    if (closed !== undefined) {
      if (stack.pop() !== closed) throw unreadable("malformed");
      if (closed === "item") items.push(lifted.slice(itemStart, tag.index));
    } else if (name !== undefined) {
      // A post with attributes or no body would not be found below, and would be skipped.
      if (name === "item" && (selfClosing === "/" || attributes?.trim() !== "")) {
        throw unreadable("malformed");
      }
      if (stack.length === 0) {
        if (name !== "rss" || ++roots > 1) throw unreadable("not RSS");
      } else if (name === "item" && stack.join("/") !== "rss/channel") {
        throw unreadable("malformed");
      }
      if (name === "item") itemStart = end;
      if (selfClosing !== "/") stack.push(name);
    }
  }
  if (lifted.slice(end).trim() !== "") throw unreadable("malformed");
  if (roots === 0) throw unreadable("not RSS");
  if (stack.length > 0) throw unreadable("cut short");
  return { items, sections };
}

// A feed element's text: its CDATA section, or its entities decoded.
function field(item: string, sections: readonly string[], name: string): string {
  const raw = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "u").exec(item)?.[1]?.trim() ?? "";
  const lifted = PLACEHOLDER.exec(raw)?.[1];
  return lifted === undefined ? decodeEntities(raw) : (sections[Number(lifted)] ?? "");
}

// The title leads with the product when it does not already name it, so an entry stands alone in
// a list of several tools.
function label(title: string): string {
  return /cursor/iu.test(title) ? title : `Cursor: ${title}`;
}

/**
 * The official Cursor changelog feed (`/changelog/rss.xml`, RSS 2.0): the newest 50 posts, each
 * with its full notes as HTML in `content:encoded`. A post has no version, so it is told apart
 * by the slug of its address and dated by `pubDate`. A feed whose markup is not well formed, or
 * that has a post with a missing or malformed part (a date that does not exist included), fails
 * the page rather than skipping the post, so a change of format is noticed. A post inside an XML
 * comment is not a post.
 */
export const cursorParser: Parser = {
  ordering: "date",
  parse(text) {
    const { items, sections } = skeleton(text);
    const releases: Release[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const link = field(item, sections, "link");
      const marker = LINK.exec(link)?.[1] ?? link;
      const title = field(item, sections, "title");
      const publishedAt = feedDate(field(item, sections, "pubDate"));
      const notes = htmlToMarkdown(field(item, sections, "content:encoded").replace(MEDIA, ""));
      if (
        LINK.exec(link) === null ||
        seen.has(marker) ||
        title === "" ||
        !Number.isFinite(publishedAt) ||
        notes === ""
      ) {
        throw incomplete(marker);
      }
      seen.add(marker);
      releases.push({
        marker,
        label: label(title),
        surface: null,
        version: null,
        publishedAt,
        notes,
      });
    }
    return releases;
  },
};
