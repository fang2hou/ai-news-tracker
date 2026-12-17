import type { LocalePack, OutputMessage } from "@tracker/engine";
import { outline } from "@tracker/engine";
import type { OutlineGroup } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

import { SLACK_LIMITS, limitViolations } from "./limits.ts";
import type {
  Button,
  ImageElement,
  MrkdwnText,
  RichPart,
  RichSection,
  RichText,
  SlackBlock,
  SlackPayload,
} from "./limits.ts";
import { cleanLine, mrkdwnLines, mrkdwnText, plainLine, plainText, richText } from "./text.ts";

// Below Slack's own limits: a message is read on a phone, and a part that fills its limit is a
// wall of text there.
const TITLE_LIMIT = 200;
const SUMMARY_LIMIT = 600;
const POINT_LIMIT = 300;
const NOTE_LIMIT = 300;
const DISCUSSION_LIMIT = 400;
const HEADING_LIMIT = 100;
const NAME_LIMIT = 100;
const URL_LIMIT = 2048;

const BUTTON_MARKS = { details: "📖", source: "🔗", thread: "💬" } as const;
const NOTICE_MARKS = { problem: "🚨", recovered: "✅" } as const;

export interface RenderOptions {
  // Wraps the message in one container block, the frame the source heads. When off, the same
  // blocks stand on their own: the title is Slack's own `header` block when it fits one, the
  // source is a context line under it, and a divider sits between the body and the buttons.
  readonly container: boolean;
}

function mrkdwn(text: string): MrkdwnText {
  return { type: "mrkdwn", text, verbatim: true };
}

function section(...elements: RichText[]): RichSection {
  return { type: "rich_text_section", elements };
}

// Rich text blocks sit flush against each other, so a part that is not the last ends on one.
const GAP = section({ type: "text", text: "\n" });

// An http(s) address without credentials, or null.
function safeUrl(value: string | null | undefined, limit: number): string | null {
  const url = value === null || value === undefined ? null : URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.href.length <= limit ? url.href : null;
}

function host(href: string): string {
  return new URL(href).hostname.replace(/^www\./u, "");
}

function heading(group: OutlineGroup, locale: LocalePack): RichText[] {
  if (group.label !== undefined) {
    const label = richText(group.label, HEADING_LIMIT, true);
    if (label.length === 0) return [];
    return group.mark === undefined ? label : [{ type: "text", text: `${group.mark} ` }, ...label];
  }
  const title = group.title === undefined ? [] : richText(group.title, HEADING_LIMIT, true);
  return title.length > 0 ? title : richText(locale.label("card.points"), HEADING_LIMIT, true);
}

// The label that opens a reading, in bold; its own trailing space stays outside the bold.
function insightLabel(locale: LocalePack): RichText[] {
  const label = locale.label("card.insight");
  const word = richText(label, HEADING_LIMIT, true);
  return label.endsWith(" ") && word.length > 0 ? [...word, { type: "text", text: " " }] : word;
}

function textLength(elements: readonly RichText[]): number {
  return elements.reduce((total, one) => total + one.text.length, 0);
}

// A group's heading and each point's text and reading, rendered once.
interface GroupTexts {
  readonly head: readonly RichText[];
  readonly points: readonly { readonly text: RichText[]; readonly note: RichText[] }[];
}

function groupTexts(group: OutlineGroup, locale: LocalePack): GroupTexts {
  const points: { text: RichText[]; note: RichText[] }[] = [];
  for (const point of group.points) {
    const text = richText(point.text, POINT_LIMIT);
    if (text.length === 0) continue;
    points.push({ text, note: point.note === undefined ? [] : richText(point.note, NOTE_LIMIT) });
  }
  return { head: heading(group, locale), points };
}

// A part of the body: its heading, the points as a list, and each reading as a quote right under
// the point it reads. A quote keeps the full width, so it wraps no sooner than the point. A long
// run of points is split into lists that each stay within the text limit of one part.
function groupPart(
  group: GroupTexts,
  points: GroupTexts["points"],
  locale: LocalePack,
): RichPart[] {
  const parts: RichPart[] = [];
  let run: RichSection[] = [];
  let runLength = 0;
  for (const { text, note } of points) {
    if (run.length > 0 && runLength + textLength(text) > SLACK_LIMITS.text) {
      parts.push({ type: "rich_text_list", style: "bullet", elements: run });
      run = [];
      runLength = 0;
    }
    run.push(section(...text));
    runLength += textLength(text);
    if (note.length > 0) {
      parts.push({ type: "rich_text_list", style: "bullet", elements: run });
      parts.push({
        type: "rich_text_quote",
        elements: [{ type: "text", text: "💡 " }, ...insightLabel(locale), ...note],
      });
      run = [];
      runLength = 0;
    }
  }
  if (run.length > 0) parts.push({ type: "rich_text_list", style: "bullet", elements: run });
  return parts.length === 0
    ? []
    : [...(group.head.length === 0 ? [] : [section(...group.head)]), ...parts];
}

function button(id: string, mark: string, label: string, url: string, primary = false): Button {
  return {
    type: "button",
    action_id: id,
    text: { type: "plain_text", text: plainLine(`${mark} ${label}`, SLACK_LIMITS.buttonText) },
    url,
    ...(primary ? { style: "primary" as const } : {}),
  };
}

/**
 * The message for one entry: where it came from, the headline, the summary, its points with the
 * model's readings right under them, what the comments say, and buttons to the entry page, the
 * original and the thread. By default everything sits in one container block headed by the
 * source; `options.container` turns that frame off, heading the title with Slack's own `header`
 * block where it fits one. It never shows the tier.
 */
export function renderMessage(
  message: OutputMessage,
  locale: LocalePack,
  options: RenderOptions = { container: true },
): SlackPayload {
  const { document, entry } = message;
  const details = safeUrl(message.detailUrl, URL_LIMIT);
  if (details === null) {
    throw new AppError("invalid_data", "The detail URL is not an http(s) address.");
  }
  const headlineText = richText(document.headline, TITLE_LIMIT, true);
  const titleText =
    headlineText.length > 0 ? headlineText : richText(entry.title, TITLE_LIMIT, true);
  if (titleText.length === 0) throw new AppError("invalid_data", "The entry has no title to show.");
  const rawTitle = headlineText.length > 0 ? document.headline : entry.title;

  const card = outline(document);
  // Every link comes from a program-owned field. The entry's own address stands in when the
  // document's source link cannot be shown.
  const source = safeUrl(document.links.source, URL_LIMIT) ?? safeUrl(entry.url, URL_LIMIT);
  const thread = safeUrl(document.links.discussion, URL_LIMIT);

  // Cleaned once, then escaped for each place it goes: a header, an alt text or mrkdwn.
  const name = plainText(message.origin.name) || host(details);
  const submitter = document.attribution === undefined ? "" : plainText(document.attribution);
  // A submission says who sent it in; a discussion, whose piece it is about. An update posted
  // anew says so first.
  const about =
    submitter !== ""
      ? locale.label("card.submittedBy", { name: submitter })
      : thread !== null && source !== null
        ? locale.label("card.articleOn", { site: host(source) })
        : "";
  const byline = [message.updated ? locale.label("card.updated") : "", about]
    .filter((part) => part !== "")
    .join(" · ");
  const iconUrl = safeUrl(message.origin.iconUrl, SLACK_LIMITS.imageUrl);
  const icon: ImageElement | null =
    iconUrl === null
      ? null
      : { type: "image", image_url: iconUrl, alt_text: plainLine(name, NAME_LIMIT) };

  const discussion = card.discussion === null ? [] : richText(card.discussion, DISCUSSION_LIMIT);
  const summary = richText(card.summary, SUMMARY_LIMIT);
  const groups = card.groups.map((group) => groupTexts(group, locale));
  const buttons = [
    button("details", BUTTON_MARKS.details, locale.label("card.details"), details, true),
    ...(source === null
      ? []
      : [button("source", BUTTON_MARKS.source, locale.label("card.source"), source)]),
    ...(thread === null
      ? []
      : [button("thread", BUTTON_MARKS.thread, locale.label("card.thread"), thread)]),
  ];
  const title: SlackBlock = { type: "rich_text", elements: [section(...titleText)] };
  const actions: SlackBlock = { type: "actions", elements: buttons };

  // A `header` block is Slack's own prominent, larger title, but it is plain_text: no bold, no
  // code span, and a hard 150-character limit Slack rejects a longer text against outright. A
  // title that needs either stays the bold rich_text title instead, so nothing is truncated or
  // loses its formatting. `cleanLine` is the same cleaning `plainLine` cuts to fit a limit, so an
  // address or a mention is broken here exactly as everywhere else a title is shown unformatted;
  // measuring its own length, after that breaking, keeps a title that only clears 150 once broken
  // from being cut down to fit instead of falling back.
  const headerTitle = cleanLine(rawTitle);
  const titleHasCode = titleText.some((one) => one.style?.code === true);
  const header: SlackBlock =
    !titleHasCode && headerTitle.length > 0 && headerTitle.length <= SLACK_LIMITS.headerText
      ? { type: "header", text: { type: "plain_text", text: headerTitle } }
      : title;

  // The blocks with only the first `shown` points, in order.
  const blocksWith = (shown: number): SlackBlock[] => {
    const parts: RichPart[][] = [];
    let left = shown;
    for (const group of groups) {
      const points = group.points.slice(0, Math.max(left, 0));
      left -= points.length;
      const part = groupPart(group, points, locale);
      if (part.length > 0) parts.push(part);
    }
    if (discussion.length > 0) {
      parts.push([
        section(...richText(locale.label("card.comments"), HEADING_LIMIT, true)),
        section(...discussion),
      ]);
    }
    const body: SlackBlock[] = [
      ...(summary.length === 0
        ? []
        : [
            {
              type: "rich_text" as const,
              elements: [section(...summary), ...(parts.length > 0 ? [GAP] : [])],
            },
          ]),
      ...parts.map((part, index) => ({
        type: "rich_text" as const,
        elements: index < parts.length - 1 ? [...part, GAP] : part,
      })),
    ];
    return options.container
      ? [
          {
            type: "container",
            title: { type: "plain_text", text: plainLine(name, SLACK_LIMITS.containerTitle) },
            ...(byline === ""
              ? {}
              : {
                  subtitle: {
                    type: "plain_text" as const,
                    text: plainLine(byline, SLACK_LIMITS.containerSubtitle),
                  },
                }),
            ...(icon === null ? {} : { icon }),
            has_header_divider: true,
            child_blocks: [title, ...body, actions],
          },
        ]
      : [
          header,
          {
            type: "context",
            elements: [
              ...(icon === null ? [] : [icon]),
              mrkdwn(mrkdwnText(name, NAME_LIMIT)),
              ...(byline === "" ? [] : [mrkdwn(mrkdwnText(byline, NAME_LIMIT))]),
            ],
          },
          ...body,
          // Separates the body from the buttons, only when there is a body to separate: with no
          // summary and no groups, the source line would already sit right above the buttons.
          ...(body.length > 0 ? [{ type: "divider" as const }] : []),
          actions,
        ];
  };
  const fallback = [
    mrkdwnText(document.headline || entry.title, TITLE_LIMIT),
    mrkdwnText(card.summary, SUMMARY_LIMIT),
  ]
    .filter((line) => line !== "")
    .join("\n");
  const payloadWith = (shown: number): SlackPayload => ({
    text: fallback || name,
    blocks: blocksWith(shown),
    unfurl_links: false,
    unfurl_media: false,
  });

  // A message shows every point unless Slack would refuse its blocks, as when there are more
  // groups than a container holds; then points go from the end, each with its reading, until it
  // fits. The blocks only grow with each point, so the most that fit is found by halving.
  let most = 0;
  let over = groups.reduce((total, group) => total + group.points.length, 0) + 1;
  while (over - most > 1) {
    const middle = Math.floor((most + over) / 2);
    if (limitViolations(payloadWith(middle)).length === 0) most = middle;
    else over = middle;
  }
  return payloadWith(most);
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
  const lead = title === "" ? mark : `${mark} *${title}*`;
  const seconds = Math.floor(now / 1000);
  const stamp = new Date(now).toISOString().replace(/\.\d{3}Z$/u, "Z");
  return {
    text: title === "" ? mark : `${mark} ${title}`,
    blocks: [
      { type: "section", text: mrkdwn(lead) },
      ...(body === "" ? [] : [{ type: "section" as const, text: mrkdwn(body) }]),
      {
        type: "context",
        elements: [mrkdwn(`<!date^${seconds}^{date_short_pretty} {time}|${stamp}>`)],
      },
    ],
    unfurl_links: false,
    unfurl_media: false,
  };
}
