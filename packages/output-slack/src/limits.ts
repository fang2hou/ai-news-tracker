import { AppError } from "@tracker/kernel";

// https://docs.slack.dev/reference/block-kit/blocks and the block, element and text object pages
// under it, and https://docs.slack.dev/reference/methods/chat.postMessage for `text`. Checked
// 2026-12-02.
export const SLACK_LIMITS = {
  blocks: 50,
  text: 3000,
  contextElements: 10,
  // Slack recommends at most 4,000 characters in the top-level text, the notification fallback.
  fallback: 4000,
  containerChildren: 10,
  containerTitle: 150,
  containerSubtitle: 150,
  headerText: 150,
  actionsElements: 25,
  buttonText: 75,
  buttonUrl: 3000,
  imageUrl: 3000,
  altText: 2000,
} as const;

export interface MrkdwnText {
  readonly type: "mrkdwn";
  readonly text: string;
  // Slack leaves the text as written: no automatic links, channel names or mentions.
  readonly verbatim: true;
}

export interface PlainText {
  readonly type: "plain_text";
  readonly text: string;
}

export interface ImageElement {
  readonly type: "image";
  readonly image_url: string;
  readonly alt_text: string;
}

// Rich text is shown as written: nothing in a text element is read as markup.
export interface RichText {
  readonly type: "text";
  readonly text: string;
  readonly style?: { readonly bold?: true; readonly code?: true };
}

export interface RichSection {
  readonly type: "rich_text_section";
  readonly elements: readonly RichText[];
}

export interface RichList {
  readonly type: "rich_text_list";
  readonly style: "bullet";
  readonly elements: readonly RichSection[];
}

export interface RichQuote {
  readonly type: "rich_text_quote";
  readonly elements: readonly RichText[];
}

export type RichPart = RichSection | RichList | RichQuote;

// A link button: it opens its URL.
export interface Button {
  readonly type: "button";
  readonly action_id: string;
  readonly text: PlainText;
  readonly url: string;
  readonly style?: "primary";
}

export type SlackBlock =
  | { readonly type: "header"; readonly text: PlainText }
  | { readonly type: "divider" }
  | { readonly type: "section"; readonly text: MrkdwnText }
  | { readonly type: "context"; readonly elements: readonly (MrkdwnText | ImageElement)[] }
  | { readonly type: "rich_text"; readonly elements: readonly RichPart[] }
  | { readonly type: "actions"; readonly elements: readonly Button[] }
  | {
      readonly type: "container";
      readonly title: PlainText;
      readonly subtitle?: PlainText;
      readonly icon?: ImageElement;
      readonly has_header_divider: true;
      readonly child_blocks: readonly SlackBlock[];
    };

export interface SlackPayload {
  // The fallback for notifications and screen readers.
  readonly text: string;
  readonly blocks: readonly SlackBlock[];
  readonly unfurl_links: false;
  readonly unfurl_media: false;
}

function richTexts(part: RichPart): readonly RichText[] {
  return part.type === "rich_text_list"
    ? part.elements.flatMap((one) => one.elements)
    : part.elements;
}

// Every way the payload would break a Slack limit, empty when it would be accepted. Slack
// rejects an empty text, so a blank one counts.
export function limitViolations(payload: SlackPayload): string[] {
  const problems: string[] = [];
  const check = (what: string, value: string, limit: number): void => {
    if (value.length > limit) problems.push(`${what} is longer than ${limit}`);
    if (value.trim() === "") problems.push(`${what} is empty`);
  };
  const image = (what: string, element: ImageElement): void => {
    check(`${what} url`, element.image_url, SLACK_LIMITS.imageUrl);
    check(`${what} alt text`, element.alt_text, SLACK_LIMITS.altText);
  };
  const visit = (where: string, block: SlackBlock): void => {
    switch (block.type) {
      case "header":
        check(`${where} text`, block.text.text, SLACK_LIMITS.headerText);
        return;
      case "divider":
        return;
      case "section":
        check(`${where} text`, block.text.text, SLACK_LIMITS.text);
        return;
      case "context":
        if (block.elements.length === 0) problems.push(`${where} has no elements`);
        if (block.elements.length > SLACK_LIMITS.contextElements) {
          problems.push(`${where} has more than ${SLACK_LIMITS.contextElements} elements`);
        }
        for (const [at, element] of block.elements.entries()) {
          if (element.type === "image") image(`${where} element ${at}`, element);
          else check(`${where} element ${at}`, element.text, SLACK_LIMITS.text);
        }
        return;
      case "rich_text":
        if (block.elements.length === 0) problems.push(`${where} has no elements`);
        for (const [at, part] of block.elements.entries()) {
          const texts = richTexts(part);
          if (texts.length === 0) problems.push(`${where} part ${at} is empty`);
          // A line break is a text of its own, so only an empty string is refused here.
          if (texts.some((one) => one.text === ""))
            problems.push(`${where} part ${at} has an empty text`);
          const length = texts.reduce((total, one) => total + one.text.length, 0);
          if (length > SLACK_LIMITS.text)
            problems.push(`${where} part ${at} is longer than ${SLACK_LIMITS.text}`);
        }
        return;
      case "actions":
        if (block.elements.length === 0) problems.push(`${where} has no elements`);
        if (block.elements.length > SLACK_LIMITS.actionsElements) {
          problems.push(`${where} has more than ${SLACK_LIMITS.actionsElements} elements`);
        }
        for (const [at, button] of block.elements.entries()) {
          check(`${where} button ${at} text`, button.text.text, SLACK_LIMITS.buttonText);
          check(`${where} button ${at} url`, button.url, SLACK_LIMITS.buttonUrl);
        }
        return;
      case "container":
        check(`${where} title`, block.title.text, SLACK_LIMITS.containerTitle);
        if (block.subtitle !== undefined) {
          check(`${where} subtitle`, block.subtitle.text, SLACK_LIMITS.containerSubtitle);
        }
        if (block.icon !== undefined) image(`${where} icon`, block.icon);
        if (block.child_blocks.length === 0) problems.push(`${where} has no blocks`);
        if (block.child_blocks.length > SLACK_LIMITS.containerChildren) {
          problems.push(`${where} has more than ${SLACK_LIMITS.containerChildren} blocks`);
        }
        for (const [at, child] of block.child_blocks.entries()) {
          if (child.type === "container") problems.push(`${where} block ${at} nests a container`);
          visit(`${where} block ${at}`, child);
        }
        return;
      default:
        block satisfies never;
    }
  };
  check("text", payload.text, SLACK_LIMITS.fallback);
  if (payload.blocks.length > SLACK_LIMITS.blocks) {
    problems.push(`more than ${SLACK_LIMITS.blocks} blocks`);
  }
  for (const [index, block] of payload.blocks.entries()) visit(`block ${index}`, block);
  if (payload.unfurl_links || payload.unfurl_media) problems.push("links unfurl");
  return problems;
}

// The renderers fit every payload to the limits; this is the last guard before a send, so a
// rendering bug fails the delivery instead of being sent and rejected.
export function assertWithinLimits(payload: SlackPayload): void {
  const problems = limitViolations(payload);
  if (problems.length > 0) {
    throw new AppError("internal", `The Slack payload breaks a limit: ${problems.join("; ")}.`, {
      details: { problems },
    });
  }
}
