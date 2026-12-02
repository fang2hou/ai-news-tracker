import { AppError } from "@tracker/kernel";

// https://docs.slack.dev/reference/block-kit/blocks and the block and text object pages under it,
// and https://docs.slack.dev/reference/methods/chat.postMessage for `text`. Checked 2026-12-02.
export const SLACK_LIMITS = {
  blocks: 50,
  text: 3000,
  contextElements: 10,
  // Slack recommends at most 4,000 characters in the top-level text, the notification fallback.
  fallback: 4000,
} as const;

export interface MrkdwnText {
  readonly type: "mrkdwn";
  readonly text: string;
  // Slack leaves the text as written: no automatic links, channel names or mentions.
  readonly verbatim: true;
}

export type SlackBlock =
  | { readonly type: "section"; readonly text: MrkdwnText }
  | { readonly type: "context"; readonly elements: readonly MrkdwnText[] };

export interface SlackPayload {
  // The fallback for notifications and screen readers.
  readonly text: string;
  readonly blocks: readonly SlackBlock[];
  readonly unfurl_links: false;
  readonly unfurl_media: false;
}

// Every way the payload would break a Slack limit, empty when it would be accepted. Slack
// rejects an empty text object, so a blank one counts.
export function limitViolations(payload: SlackPayload): string[] {
  const problems: string[] = [];
  const check = (what: string, value: string, limit: number): void => {
    if (value.length > limit) problems.push(`${what} is longer than ${limit}`);
    if (value.trim() === "") problems.push(`${what} is empty`);
  };
  check("text", payload.text, SLACK_LIMITS.fallback);
  if (payload.blocks.length > SLACK_LIMITS.blocks) {
    problems.push(`more than ${SLACK_LIMITS.blocks} blocks`);
  }
  for (const [index, block] of payload.blocks.entries()) {
    if (block.type === "section") {
      check(`block ${index} text`, block.text.text, SLACK_LIMITS.text);
      continue;
    }
    if (block.elements.length === 0) problems.push(`block ${index} has no elements`);
    if (block.elements.length > SLACK_LIMITS.contextElements) {
      problems.push(`block ${index} has more than ${SLACK_LIMITS.contextElements} elements`);
    }
    for (const [at, element] of block.elements.entries()) {
      check(`block ${index} element ${at}`, element.text, SLACK_LIMITS.text);
    }
  }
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
