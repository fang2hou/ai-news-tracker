import type { Block, LocalePack, OutputMessage, Tier } from "@tracker/engine";
import { AppError } from "@tracker/kernel";
import type { LabelVars, MessageKey } from "@tracker/locale";

import { DISCORD_LIMITS, embedLength } from "./limits.ts";
import type { Embed, EmbedField, WebhookPayload } from "./limits.ts";
import { markdownLines, markdownText, plainLine, truncate, withoutCodeMarks } from "./text.ts";

// Below Discord's own limits: a card is read on a phone, and a field that fills its limit is a
// wall of text there.
const DESCRIPTION_LIMIT = 2000;
const FIELD_LIMIT = 1000;
const ITEM_LIMIT = 500;
const NOTE_LIMIT = 400;
const LABEL_LIMIT = 64;
const BLOCK_TITLE_LIMIT = 100;
const ATTRIBUTION_LIMIT = 128;
const LINK_TEXT_LIMIT = 120;
// A longer address would crowd its field; the title still links to the detail page.
const LINK_URL_LIMIT = 512;
const TITLE_URL_LIMIT = 2048;

// Discord trims a trailing newline, so a blank line has to carry a character; a zero-width space
// is the one that shows nothing.
const GAP = "\n​";

// The accent says how important the entry is, never which source it came from.
const TIER_COLORS: Readonly<Record<Tier, number>> = {
  1: 0x95_a5_a6,
  2: 0x34_98_db,
  3: 0xe6_7e_22,
};

const NOTICE_COLORS = { problem: 0xe0_3e_3e, recovered: 0x2e_b8_6a } as const;
const NOTICE_MARKS = { problem: "🚨", recovered: "✅" } as const;

const NO_MENTIONS = { parse: [] } as const;

function label(locale: LocalePack, key: MessageKey, vars?: LabelVars): string {
  return locale.label(key, vars);
}

// An http(s) address without credentials, with parentheses encoded so it cannot close a masked
// link early. Null for anything else.
function safeUrl(value: string, limit: number): string | null {
  const url = URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  const href = url.href.replaceAll("(", "%28").replaceAll(")", "%29");
  return href.length <= limit ? href : null;
}

// The address without its scheme, which is what a reader recognises.
function linkText(href: string): string {
  const url = new URL(href);
  const path = `${url.pathname}${url.search}`.replace(/\/$/u, "");
  return markdownText(`${url.hostname.replace(/^www\./u, "")}${path}`, LINK_TEXT_LIMIT);
}

function linkField(name: string, value: string | undefined): EmbedField | null {
  const href = value === undefined ? null : safeUrl(value, LINK_URL_LIMIT);
  if (href === null) return null;
  const text = linkText(href);
  return text === "" ? null : { name, value: `[${text}](${href})` };
}

// A block as units that are kept or dropped whole (an item and its note go in together), and a
// shortened first unit for when not even one fits.
interface BlockParts {
  readonly name: string;
  readonly units: readonly string[];
  readonly shortened: (limit: number) => string;
}

function blockParts(block: Block, locale: LocalePack): BlockParts {
  switch (block.kind) {
    case "points": {
      const title = block.title === undefined ? "" : markdownText(block.title, BLOCK_TITLE_LIMIT);
      const first = block.items.find((item) => markdownText(item.text, 1) !== "");
      return {
        name: title === "" ? label(locale, "card.points") : title,
        units: block.items.map((item) => {
          const tag = item.label === undefined ? "" : markdownText(item.label, LABEL_LIMIT);
          const text = markdownText(item.text, ITEM_LIMIT);
          const note = item.note === undefined ? "" : markdownText(item.note, NOTE_LIMIT);
          if (text === "") return "";
          const line = `- ${tag === "" ? "" : `**${tag}** · `}${text}`;
          return note === "" ? line : `${line}\n-# ${note}`;
        }),
        shortened: (limit) =>
          first === undefined ? "" : prefixed("- ", markdownText(first.text, limit - 2)),
      };
    }
    case "discussion": {
      const summary = markdownText(block.summary, ITEM_LIMIT);
      return {
        name: label(locale, "card.discussion"),
        units: [
          summary,
          ...block.stances.map((stance) => {
            const tag = markdownText(stance.label, LABEL_LIMIT);
            const text = markdownText(stance.text, ITEM_LIMIT);
            if (text === "") return "";
            const line = `- ${tag === "" ? "" : `**${tag}** · `}${text}`;
            const quote = stance.quote === undefined ? "" : markdownText(stance.quote, NOTE_LIMIT);
            return quote === "" ? line : `${line}\n-# ${quote}`;
          }),
        ],
        shortened: (limit) =>
          markdownText(block.summary, limit) ||
          prefixed("- ", markdownText(block.stances[0]?.text ?? "", limit - 2)),
      };
    }
    case "quote": {
      const source = block.source === undefined ? "" : markdownText(block.source, LABEL_LIMIT);
      return {
        name: label(locale, "card.quote"),
        units: [
          prefixed("> ", markdownText(block.text, FIELD_LIMIT - 2)),
          ...(source === "" ? [] : [`-# — ${source}`]),
        ],
        shortened: (limit) => prefixed("> ", markdownText(block.text, limit - 2)),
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
 * The card for one entry. The title, tier, footer and links are always kept; the summary comes
 * next, then the blocks in document order. A block that does not fit whole is shortened and every
 * block after it is dropped.
 */
export function renderCard(message: OutputMessage, locale: LocalePack): WebhookPayload {
  const { document, entry } = message;
  const url = safeUrl(message.detailUrl, TITLE_URL_LIMIT);
  if (url === null) {
    throw new AppError("invalid_data", "The detail URL is not an http(s) address.");
  }
  const title =
    markdownText(withoutCodeMarks(document.headline), DISCORD_LIMITS.title) ||
    markdownText(withoutCodeMarks(entry.title), DISCORD_LIMITS.title);
  if (title === "") throw new AppError("invalid_data", "The entry has no title to show.");

  const author = { name: label(locale, `site.tier.${message.tier}`) };
  const attribution =
    document.attribution === undefined ? "" : plainLine(document.attribution, ATTRIBUTION_LIMIT);
  const footer =
    attribution === "" ? undefined : { text: label(locale, "card.via", { name: attribution }) };

  // Every link comes from a program-owned field. The entry's own address stands in when the
  // document's source link cannot be shown.
  const links = [
    linkField(label(locale, "card.readOriginal"), document.links.source) ??
      linkField(label(locale, "card.readOriginal"), entry.url),
    linkField(label(locale, "card.openDiscussion"), document.links.discussion),
  ].filter((field) => field !== null);

  const base: Embed = {
    title,
    url,
    color: TIER_COLORS[message.tier],
    ...(entry.publishedAt === null ? {} : { timestamp: new Date(entry.publishedAt).toISOString() }),
    author,
    ...(footer === undefined ? {} : { footer }),
    fields: links,
  };
  let budget = DISCORD_LIMITS.embedTotal - embedLength(base);

  const summaryLabel = label(locale, "card.summary");
  const summaryText = markdownText(
    document.summary,
    Math.min(DESCRIPTION_LIMIT, budget) - summaryLabel.length - GAP.length,
  );
  const description = summaryText === "" ? "" : `${summaryLabel}${summaryText}`;
  budget -= description.length + GAP.length;

  const blocks: EmbedField[] = [];
  const room = DISCORD_LIMITS.fields - links.length;
  for (const block of document.blocks) {
    if (blocks.length >= room) break;
    const parts = blockParts(block, locale);
    const name = truncate(parts.name, DISCORD_LIMITS.fieldName);
    const limit = Math.min(FIELD_LIMIT, budget - name.length) - GAP.length;
    const { value, complete } = packBlock(parts, limit);
    if (value === "") {
      if (complete) continue;
      break;
    }
    blocks.push({ name, value });
    budget -= name.length + value.length;
    if (!complete) break;
  }

  // One blank line sets each part apart from the next: the summary from the first field, and the
  // last block from the links. A whole spacer field would leave too much air.
  const last = blocks.at(-1);
  if (last !== undefined && links.length > 0) {
    blocks[blocks.length - 1] = { ...last, value: `${last.value}${GAP}` };
  }
  const fields = [...blocks, ...links];
  return {
    embeds: [
      {
        ...base,
        ...(description === ""
          ? {}
          : { description: fields.length === 0 ? description : `${description}${GAP}` }),
        fields,
      },
    ],
    allowed_mentions: NO_MENTIONS,
  };
}

export interface NoticeContent {
  readonly title: string;
  readonly body: string;
  readonly severity: "problem" | "recovered";
}

// A maintainer notice is a status, not news: a flat accent and mark say problem or recovery, and
// there is no page to link to. Its text is escaped like the rest of a card.
export function renderNotice(notice: NoticeContent, now: number): WebhookPayload {
  const mark = NOTICE_MARKS[notice.severity];
  const title = markdownText(notice.title, DISCORD_LIMITS.title - mark.length - 1);
  const body = markdownLines(notice.body, DISCORD_LIMITS.description);
  return {
    embeds: [
      {
        title: title === "" ? mark : `${mark} ${title}`,
        color: NOTICE_COLORS[notice.severity],
        timestamp: new Date(now).toISOString(),
        ...(body === "" ? {} : { description: body }),
      },
    ],
    allowed_mentions: NO_MENTIONS,
  };
}
