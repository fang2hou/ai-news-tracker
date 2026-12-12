import { AppError } from "@tracker/kernel";

import { decodeEntities, htmlToMarkdown } from "./html.ts";
import type { Parser, Release } from "./release.ts";

const ITEM = /<item>([\s\S]*?)<\/item>/gu;
const LINK = /^https:\/\/cursor\.com\/changelog\/([\w-]+)$/u;
// The posts embed images and videos as a paragraph of escaped `<figure>` markup, which would
// reach the notes as literal tags and addresses.
const MEDIA = /<p>\s*&lt;figure(?:&gt;|\s)[\s\S]*?&lt;\/figure&gt;\s*<\/p>/gu;
const CDATA = /^<!\[CDATA\[([\s\S]*)\]\]>$/u;

function incomplete(marker: string): AppError {
  return new AppError("invalid_response", "A Cursor changelog entry is incomplete", {
    details: { marker },
  });
}

function unreadable(reason: string): AppError {
  return new AppError("invalid_response", `The Cursor changelog feed is ${reason}`);
}

// A feed element's text, with its CDATA wrapper removed or its entities decoded.
function field(item: string, name: string): string {
  const raw = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "u").exec(item)?.[1]?.trim() ?? "";
  const cdata = CDATA.exec(raw)?.[1];
  return cdata ?? decodeEntities(raw);
}

// The title leads with the product when it does not already name it, so an entry stands alone in
// a list of several tools.
function label(title: string): string {
  return /cursor/iu.test(title) ? title : `Cursor: ${title}`;
}

/**
 * The official Cursor changelog feed (`/changelog/rss.xml`, RSS 2.0): the newest 50 posts, each
 * with its full notes as HTML in `content:encoded`. A post has no version, so it is told apart
 * by the slug of its address and dated by `pubDate`. A feed that is not RSS, is cut short, or
 * has a post with a missing or malformed part fails the page rather than skipping the post, so a
 * change of format is noticed.
 */
export const cursorParser: Parser = {
  ordering: "date",
  parse(text) {
    if (!/<rss\b/u.test(text) || !/<channel>/u.test(text)) throw unreadable("not RSS");
    if (!/<\/channel>\s*<\/rss>\s*$/u.test(text)) throw unreadable("cut short");
    const items = [...text.matchAll(ITEM)];
    if (items.length !== (text.match(/<item>/gu)?.length ?? 0)) throw unreadable("cut short");
    const releases: Release[] = [];
    const seen = new Set<string>();
    for (const [, item = ""] of items) {
      const link = field(item, "link");
      const marker = LINK.exec(link)?.[1] ?? link;
      const title = field(item, "title");
      const publishedAt = Date.parse(field(item, "pubDate"));
      const notes = htmlToMarkdown(field(item, "content:encoded").replace(MEDIA, ""));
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
