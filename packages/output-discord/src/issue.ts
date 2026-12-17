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

// The entries a paragraph draws on, as one line of masked links under it.
function linkLine(links: IssueMessage["sections"][number]["paragraphs"][number]["links"]): string {
  const shown = links.flatMap((link) => {
    const url = safeUrl(link.url, URL_LIMIT);
    const label = markdownText(link.label, LABEL_LIMIT);
    return url === null || label === "" ? [] : [`[${label}](${url})`];
  });
  return shown.length === 0 ? "" : `↳ ${shown.join(" · ")}`;
}

/**
 * One issue as one message: its name and date as the embed title (a link to the issue page), the
 * headline in bold, then each section's heading and paragraphs, every paragraph followed by links
 * to the entries it draws on, and a button to the issue page. The writer keeps an issue far
 * below Discord's limits; if one still would not fit, sections go from the end, the issue page
 * holding the whole of it.
 */
export function renderIssue(message: IssueMessage, locale: LocalePack): WebhookPayload {
  const url = safeUrl(message.url, URL_LIMIT);
  if (url === null) throw new AppError("invalid_data", "The issue URL is not an http(s) address.");
  const date = formatDay(locale.id, message.window.windowEnd, message.timeZone);
  const title = plainLine(`${message.digest.title} · ${date}`, DISCORD_LIMITS.title);
  const headline = markdownText(message.headline, DISCORD_LIMITS.title);
  const bold = headline === "" ? "" : `**${headline}**`;
  // The lede shares the description with the headline above it and the blank line between.
  const ledeLimit = DISCORD_LIMITS.description - (bold === "" ? 0 : bold.length + 2);
  const lede = message.lede === null ? "" : markdownText(message.lede, ledeLimit);
  const sections = message.sections.map((section) => {
    const heading = markdownText(section.heading, HEADING_LIMIT);
    const paragraphs = section.paragraphs.map((paragraph) =>
      [markdownText(paragraph.text, DISCORD_LIMITS.description), linkLine(paragraph.links)]
        .filter((line) => line !== "")
        .join("\n"),
    );
    return [heading === "" ? "" : `**${heading}**`, ...paragraphs]
      .filter((part) => part !== "")
      .join("\n");
  });
  const describe = (shown: number): string =>
    [bold, lede, ...sections.slice(0, shown)].filter((part) => part !== "").join("\n\n");
  let shown = sections.length;
  while (shown > 0 && describe(shown).length > DISCORD_LIMITS.description) shown -= 1;
  const description = describe(shown);
  if (description === "" || description.length > DISCORD_LIMITS.description) {
    throw new AppError("invalid_data", "The issue has nothing that fits a Discord message.");
  }
  return {
    embeds: [{ title, url, color: ACCENT, description }],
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
