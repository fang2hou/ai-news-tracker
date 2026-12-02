import type { Block, LocalePack, OutputMessage } from "@tracker/engine";
import { AppError } from "@tracker/kernel";
import type { LabelVars, MessageKey } from "@tracker/locale";

import { SLACK_LIMITS } from "./limits.ts";
import type { MrkdwnText, SlackBlock, SlackPayload } from "./limits.ts";
import { mrkdwnLines, mrkdwnText } from "./text.ts";

// Below Slack's own limits: a message is read on a phone, and a section that fills its limit is
// a wall of text there.
const TITLE_LIMIT = 200;
const SUMMARY_LIMIT = 2000;
const BLOCK_LIMIT = 1000;
const ITEM_LIMIT = 500;
const NOTE_LIMIT = 400;
const LABEL_LIMIT = 64;
const BLOCK_TITLE_LIMIT = 100;
const ATTRIBUTION_LIMIT = 128;
const LINK_TEXT_LIMIT = 120;
const LINK_URL_LIMIT = 512;
const DETAIL_URL_LIMIT = 2048;
const FALLBACK_LIMIT = 300;
// The title, the context line, the summary and the links take one block each.
const FIXED_BLOCKS = 4;

const NOTICE_MARKS = { problem: "🚨", recovered: "✅" } as const;

function label(locale: LocalePack, key: MessageKey, vars?: LabelVars): string {
  return locale.label(key, vars);
}

function mrkdwn(text: string): MrkdwnText {
  return { type: "mrkdwn", text, verbatim: true };
}

function section(text: string): SlackBlock {
  return { type: "section", text: mrkdwn(text) };
}

// An http(s) address without credentials, written so it cannot end a `<url|text>` link early,
// with `&` as the entity Slack expects. Null for anything else.
function safeUrl(value: string, limit: number): string | null {
  const url = URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  const href = url.href
    .replaceAll("|", "%7C")
    .replaceAll("<", "%3C")
    .replaceAll(">", "%3E")
    .replaceAll("&", "&amp;");
  return href.length <= limit ? href : null;
}

// The address without its scheme, which is what a reader recognises.
function linkText(href: string): string {
  const url = new URL(href.replaceAll("&amp;", "&"));
  const path = `${url.pathname}${url.search}`.replace(/\/$/u, "");
  return mrkdwnText(`${url.hostname.replace(/^www\./u, "")}${path}`, LINK_TEXT_LIMIT);
}

function linkElement(name: string, value: string | undefined): MrkdwnText | null {
  const href = value === undefined ? null : safeUrl(value, LINK_URL_LIMIT);
  if (href === null) return null;
  const text = linkText(href);
  return text === "" ? null : mrkdwn(`${mrkdwnText(name, LABEL_LIMIT)} <${href}|${text}>`);
}

// When the entry was published, in each reader's own time zone, with the UTC time as the text a
// client that cannot format dates shows.
function dateElement(at: number): MrkdwnText {
  const seconds = Math.floor(at / 1000);
  const fallback = new Date(at).toISOString().replace(/\.\d{3}Z$/u, "Z");
  return mrkdwn(`<!date^${seconds}^{date_short_pretty} {time}|${fallback}>`);
}

// A block as units that are kept or dropped whole (an item and its note go in together), and a
// shortened first unit for when not even one fits.
interface BlockParts {
  readonly name: string;
  readonly units: readonly string[];
  readonly shortened: (limit: number) => string;
}

function item(tag: string, text: string, note: string): string {
  if (text === "") return "";
  const line = `• ${tag === "" ? "" : `*${tag}* · `}${text}`;
  return note === "" ? line : `${line}\n      _${note}_`;
}

function blockParts(block: Block, locale: LocalePack): BlockParts {
  switch (block.kind) {
    case "points": {
      const title = block.title === undefined ? "" : mrkdwnText(block.title, BLOCK_TITLE_LIMIT);
      const first = block.items.find((one) => mrkdwnText(one.text, 1) !== "");
      return {
        name: title === "" ? mrkdwnText(label(locale, "card.points"), BLOCK_TITLE_LIMIT) : title,
        units: block.items.map((one) =>
          item(
            one.label === undefined ? "" : mrkdwnText(one.label, LABEL_LIMIT),
            mrkdwnText(one.text, ITEM_LIMIT),
            one.note === undefined ? "" : mrkdwnText(one.note, NOTE_LIMIT),
          ),
        ),
        shortened: (limit) =>
          first === undefined ? "" : prefixed("• ", mrkdwnText(first.text, limit - 2)),
      };
    }
    case "discussion":
      return {
        name: mrkdwnText(label(locale, "card.discussion"), BLOCK_TITLE_LIMIT),
        units: [
          mrkdwnText(block.summary, ITEM_LIMIT),
          ...block.stances.map((stance) =>
            item(
              mrkdwnText(stance.label, LABEL_LIMIT),
              mrkdwnText(stance.text, ITEM_LIMIT),
              stance.quote === undefined ? "" : mrkdwnText(stance.quote, NOTE_LIMIT),
            ),
          ),
        ],
        shortened: (limit) =>
          mrkdwnText(block.summary, limit) ||
          prefixed("• ", mrkdwnText(block.stances[0]?.text ?? "", limit - 2)),
      };
    case "quote": {
      const source = block.source === undefined ? "" : mrkdwnText(block.source, LABEL_LIMIT);
      return {
        name: mrkdwnText(label(locale, "card.quote"), BLOCK_TITLE_LIMIT),
        units: [
          prefixed("> ", mrkdwnText(block.text, BLOCK_LIMIT - 2)),
          ...(source === "" ? [] : [`— ${source}`]),
        ],
        shortened: (limit) => prefixed("> ", mrkdwnText(block.text, limit - 2)),
      };
    }
    default:
      return unreachable(block);
  }
}

function unreachable(value: never): never {
  throw new AppError("internal", "Unknown block kind.", { details: { value: String(value) } });
}

function prefixed(prefix: string, text: string): string {
  return text === "" ? "" : `${prefix}${text}`;
}

// The value of a block within `limit`, and whether all of it fitted.
function packBlock(parts: BlockParts, limit: number): { value: string; complete: boolean } {
  const kept: string[] = [];
  let length = 0;
  for (const unit of parts.units) {
    if (unit === "") continue;
    const cost = (kept.length === 0 ? 0 : 1) + unit.length;
    if (length + cost > limit) {
      if (kept.length === 0) return { value: parts.shortened(limit), complete: false };
      return { value: kept.join("\n"), complete: false };
    }
    kept.push(unit);
    length += cost;
  }
  return { value: kept.join("\n"), complete: true };
}

/**
 * The message for one entry. The title, the context line and the links are always kept; the
 * summary comes next, then the blocks in document order. A block that does not fit whole is
 * shortened and every block after it is dropped.
 */
export function renderMessage(message: OutputMessage, locale: LocalePack): SlackPayload {
  const { document, entry } = message;
  const url = safeUrl(message.detailUrl, DETAIL_URL_LIMIT);
  if (url === null) {
    throw new AppError("invalid_data", "The detail URL is not an http(s) address.");
  }
  const headline = mrkdwnText(document.headline, TITLE_LIMIT);
  const title = headline === "" ? mrkdwnText(entry.title, TITLE_LIMIT) : headline;
  if (title === "") throw new AppError("invalid_data", "The entry has no title to show.");

  const attribution =
    document.attribution === undefined ? "" : mrkdwnText(document.attribution, ATTRIBUTION_LIMIT);
  const context = [
    mrkdwn(mrkdwnText(label(locale, `site.tier.${message.tier}`), LABEL_LIMIT)),
    ...(entry.publishedAt === null ? [] : [dateElement(entry.publishedAt)]),
    ...(attribution === "" ? [] : [mrkdwn(label(locale, "card.via", { name: attribution }))]),
  ];

  // Every link comes from a program-owned field. The entry's own address stands in when the
  // document's source link cannot be shown.
  const links = [
    linkElement(label(locale, "card.readOriginal"), document.links.source) ??
      linkElement(label(locale, "card.readOriginal"), entry.url),
    linkElement(label(locale, "card.openDiscussion"), document.links.discussion),
  ].filter((element) => element !== null);

  const blocks: SlackBlock[] = [
    section(`*<${url}|${title}>*`),
    { type: "context", elements: context },
  ];

  const summaryLabel = mrkdwnText(label(locale, "card.summary"), LABEL_LIMIT);
  const summary = mrkdwnText(document.summary, SUMMARY_LIMIT - summaryLabel.length - 3);
  if (summary !== "") blocks.push(section(`*${summaryLabel.trimEnd()}* ${summary}`));

  const room = SLACK_LIMITS.blocks - FIXED_BLOCKS;
  let added = 0;
  for (const block of document.blocks) {
    if (added >= room) break;
    const parts = blockParts(block, locale);
    const heading = `*${parts.name}*\n`;
    const { value, complete } = packBlock(parts, BLOCK_LIMIT - heading.length);
    if (value === "") {
      if (complete) continue;
      break;
    }
    blocks.push(section(`${heading}${value}`));
    added += 1;
    if (!complete) break;
  }

  if (links.length > 0) blocks.push({ type: "context", elements: links });
  return {
    text: mrkdwnText(document.headline || entry.title, FALLBACK_LIMIT) || title,
    blocks,
    unfurl_links: false,
    unfurl_media: false,
  };
}

export interface NoticeContent {
  readonly title: string;
  readonly body: string;
  readonly severity: "problem" | "recovered";
}

// A maintainer notice is a status, not news: a mark says problem or recovery, and there is no
// page to link to. Its text is escaped like the rest of a message.
export function renderNotice(notice: NoticeContent, now: number): SlackPayload {
  const mark = NOTICE_MARKS[notice.severity];
  const title = mrkdwnText(notice.title, TITLE_LIMIT);
  const body = mrkdwnLines(notice.body, SLACK_LIMITS.text);
  const heading = title === "" ? mark : `${mark} *${title}*`;
  return {
    text: title === "" ? mark : `${mark} ${title}`,
    blocks: [
      section(heading),
      ...(body === "" ? [] : [section(body)]),
      { type: "context", elements: [dateElement(now)] },
    ],
    unfurl_links: false,
    unfurl_media: false,
  };
}
