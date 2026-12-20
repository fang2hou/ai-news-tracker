import type { IssueMessage, LocalePack } from "@tracker/engine";
import { AppError } from "@tracker/kernel";
import { formatDay } from "@tracker/locale";

import { DISCORD_LIMITS } from "./limits.ts";
import type { WebhookPayload } from "./limits.ts";
import { markdownText, plainLine } from "./text.ts";

const ACCENT = 0x58_65_f2;
const HEADING_LIMIT = 100;
const LABEL_LIMIT = 80;
const URL_LIMIT = 512;
const READ_MARK = "📰";

// An http(s) address without credentials, with parentheses encoded so it cannot close a masked
// link early. Null for anything else.
function safeUrl(value: string, limit: number): string | null {
  const url = URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  const href = url.href.replaceAll("(", "%28").replaceAll(")", "%29");
  return href.length <= limit ? href : null;
}

type Section = IssueMessage["sections"][number];

// The entries a paragraph draws on, as masked links, leaving out any that is not http(s).
function linksOf(links: Section["paragraphs"][number]["links"]): string[] {
  return links.flatMap((link) => {
    const url = safeUrl(link.url, URL_LIMIT);
    const label = markdownText(link.label, LABEL_LIMIT);
    return url === null || label === "" ? [] : [`[${label}](${url})`];
  });
}

interface Rendered {
  readonly heading: string;
  readonly paragraphs: readonly { readonly text: string; readonly links: readonly string[] }[];
}

// A section as text: its heading in bold, then each paragraph whole with a `↳` line of the first
// `links` of the section's links, in order.
function sectionText(section: Rendered, links = Number.POSITIVE_INFINITY): string {
  let left = links;
  const paragraphs = section.paragraphs.map(({ text, links: all }) => {
    const kept = all.slice(0, Math.max(0, left));
    left -= kept.length;
    return [text, kept.length === 0 ? "" : `↳ ${kept.join(" · ")}`]
      .filter((line) => line !== "")
      .join("\n");
  });
  return [section.heading === "" ? "" : `**${section.heading}**`, ...paragraphs]
    .filter((part) => part !== "")
    .join("\n");
}

function fits(text: string): boolean {
  return text.length <= DISCORD_LIMITS.description;
}

function joined(parts: readonly string[]): string {
  return parts.filter((part) => part !== "").join("\n\n");
}

// The description: the lede and as many whole sections from the start as fit. When not even the
// first section fits, it goes with fewer of its links, and when its text alone is too long, only
// the lede stays, or nothing, the title and the button leading to the issue page. A paragraph is
// never cut.
function describe(lede: string, sections: readonly Rendered[]): string {
  const opening = fits(lede) ? lede : "";
  for (let shown = sections.length; shown > 0; shown -= 1) {
    const text = joined([
      opening,
      ...sections.slice(0, shown).map((section) => sectionText(section)),
    ]);
    if (fits(text)) return text;
  }
  const [first] = sections;
  if (first !== undefined) {
    const links = first.paragraphs.reduce((total, paragraph) => total + paragraph.links.length, 0);
    for (let kept = links - 1; kept >= 0; kept -= 1) {
      const text = joined([opening, sectionText(first, kept)]);
      if (fits(text)) return text;
    }
  }
  return opening;
}

/**
 * One issue as one message: its name and date as the embed title (a link to the issue page), then
 * its lede and each section's heading and paragraphs, every paragraph followed by links to the
 * entries it draws on, and a button to the issue page. The headline is not shown: the title
 * names the issue by its day. The writer keeps an issue far below Discord's limits; one that
 * still would not fit is shortened as `describe` says, so it is always sent, the issue page
 * holding the whole of it.
 */
export function renderIssue(message: IssueMessage, locale: LocalePack): WebhookPayload {
  const url = safeUrl(message.url, URL_LIMIT);
  if (url === null) throw new AppError("invalid_data", "The issue URL is not an http(s) address.");
  const date = formatDay(locale.id, message.window.windowEnd, message.timeZone);
  const title = plainLine(`${message.digest.title} · ${date}`, DISCORD_LIMITS.title);
  const whole = Number.POSITIVE_INFINITY;
  const lede = message.lede === null ? "" : markdownText(message.lede, whole);
  const sections = message.sections.map((section) => ({
    heading: markdownText(section.heading, HEADING_LIMIT),
    paragraphs: section.paragraphs.map((paragraph) => ({
      text: markdownText(paragraph.text, whole),
      links: linksOf(paragraph.links),
    })),
  }));
  const description = describe(lede, sections);
  return {
    embeds: [{ title, url, color: ACCENT, ...(description === "" ? {} : { description }) }],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: plainLine(locale.label("card.readIssue"), DISCORD_LIMITS.buttonLabel),
            url,
            emoji: { name: READ_MARK },
          },
        ],
      },
    ],
    allowed_mentions: { parse: [] },
  };
}
