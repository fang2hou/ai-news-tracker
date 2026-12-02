import type { LocalePack, OutputMessage } from "@tracker/engine";
import { outline } from "@tracker/engine";
import type { OutlineGroup } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

import { DISCORD_LIMITS } from "./limits.ts";
import type { LinkButton, WebhookPayload } from "./limits.ts";
import { markdownLines, markdownText, plainLine, truncate, withoutCodeMarks } from "./text.ts";

// Below Discord's own limits: a card is read on a phone, and a part that fills its limit is a
// wall of text there.
const SUMMARY_LIMIT = 600;
const POINT_LIMIT = 300;
const NOTE_LIMIT = 300;
const DISCUSSION_LIMIT = 400;
const HEADING_LIMIT = 100;
const NAME_LIMIT = 128;
const TITLE_URL_LIMIT = 2048;

// Every card has the same accent: the colour says nothing about the entry, so it does not vary.
const ACCENT = 0x58_65_f2;

const NOTICE_COLORS = { problem: 0xe0_3e_3e, recovered: 0x2e_b8_6a } as const;
const NOTICE_MARKS = { problem: "🚨", recovered: "✅" } as const;

const BUTTON_MARKS = { source: "🔗", thread: "💬" } as const;

const NO_MENTIONS = { parse: [] } as const;

// An http(s) address without credentials, with parentheses encoded so it cannot close a masked
// link early. Null for anything else.
function safeUrl(value: string | null | undefined, limit: number): string | null {
  const url = value === null || value === undefined ? null : URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  const href = url.href.replaceAll("(", "%28").replaceAll(")", "%29");
  return href.length <= limit ? href : null;
}

function host(href: string): string {
  return new URL(href).hostname.replace(/^www\./u, "");
}

function heading(group: OutlineGroup, locale: LocalePack): string {
  if (group.label !== undefined) {
    const label = markdownText(group.label, HEADING_LIMIT);
    if (label === "") return "";
    return `${group.mark === undefined ? "" : `${group.mark} `}**${label}**`;
  }
  const title = group.title === undefined ? "" : markdownText(group.title, HEADING_LIMIT);
  return `**${title === "" ? markdownText(locale.label("card.points"), HEADING_LIMIT) : title}**`;
}

// A part of the description: a heading, then its lines. Each point is a list item; the model's
// reading of it is a quote right under it, opened by a label that says whose reading it is.
function groupLines(group: OutlineGroup, locale: LocalePack): string[] {
  const lines: string[] = [];
  for (const point of group.points) {
    const text = markdownText(point.text, POINT_LIMIT);
    if (text === "") continue;
    lines.push(`- ${text}`);
    const note = point.note === undefined ? "" : markdownText(point.note, NOTE_LIMIT);
    if (note !== "") lines.push(`> ${insightLabel(locale)}${note}`);
  }
  const head = heading(group, locale);
  return lines.length === 0 ? [] : [...(head === "" ? [] : [head]), ...lines];
}

// Bold stops before the label's own trailing space: Markdown does not close `**` after a space.
function insightLabel(locale: LocalePack): string {
  const label = locale.label("card.insight");
  const word = markdownText(label, HEADING_LIMIT);
  return word === "" ? "" : `**${word}**${label.endsWith(" ") ? " " : ""}`;
}

function linkButton(label: string, mark: string, url: string): LinkButton {
  return {
    type: 2,
    style: 5,
    label: plainLine(label, DISCORD_LIMITS.buttonLabel),
    url,
    emoji: { name: mark },
  };
}

/**
 * The card for one entry: where it came from, its headline (a link to the entry page), the
 * summary, a few points with the model's readings beside them, and what the comments say, as one
 * embed; the original and the thread as buttons; and, for a reader's submission, a line naming
 * who sent it in. It never shows the tier.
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

  const card = outline(document);
  // Every link comes from a program-owned field. The entry's own address stands in when the
  // document's source link cannot be shown.
  const source =
    safeUrl(document.links.source, DISCORD_LIMITS.buttonUrl) ??
    safeUrl(entry.url, DISCORD_LIMITS.buttonUrl);
  const thread = safeUrl(document.links.discussion, DISCORD_LIMITS.buttonUrl);

  // A discussion is about somebody else's piece, so the author line also says whose.
  const origin = plainLine(message.origin.name, NAME_LIMIT);
  const about =
    thread === null || source === null
      ? ""
      : locale.label("card.articleOn", { site: host(source) });
  // Each part is cleaned on its own: cleaning collapses the ideographic space that joins them.
  const authorName = truncate(
    [origin, plainLine(about, NAME_LIMIT)].filter((part) => part !== "").join("\u3000"),
    DISCORD_LIMITS.authorName,
  );
  const icon = safeUrl(message.origin.iconUrl, TITLE_URL_LIMIT);

  // An empty line before each part: an embed has no other way to set parts apart.
  const parts: string[][] = [];
  const summary = markdownText(card.summary, SUMMARY_LIMIT);
  if (summary !== "") parts.push([summary]);
  for (const group of card.groups) {
    const lines = groupLines(group, locale);
    if (lines.length > 0) parts.push(lines);
  }
  const discussion =
    card.discussion === null ? "" : markdownText(card.discussion, DISCUSSION_LIMIT);
  if (discussion !== "") {
    parts.push([`**${markdownText(locale.label("card.comments"), HEADING_LIMIT)}**`, discussion]);
  }
  const description = parts.map((lines) => lines.join("\n")).join("\n\n");

  const buttons = [
    ...(source === null
      ? []
      : [linkButton(locale.label("card.source"), BUTTON_MARKS.source, source)]),
    ...(thread === null
      ? []
      : [linkButton(locale.label("card.thread"), BUTTON_MARKS.thread, thread)]),
  ];
  const submitter =
    document.attribution === undefined ? "" : markdownText(document.attribution, NAME_LIMIT);

  return {
    // A reader's submission is introduced the way a person posts a link: a line above the card.
    ...(submitter === "" ? {} : { content: locale.label("card.submittedBy", { name: submitter }) }),
    embeds: [
      {
        title,
        url,
        color: ACCENT,
        ...(authorName === ""
          ? {}
          : { author: { name: authorName, ...(icon === null ? {} : { icon_url: icon }) } }),
        ...(description === "" ? {} : { description }),
      },
    ],
    ...(buttons.length === 0 ? {} : { components: [{ type: 1, components: buttons }] as const }),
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
