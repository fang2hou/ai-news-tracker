import { AppError } from "@tracker/kernel";

// https://docs.discord.com/developers/resources/message#embed-object-embed-limits, and
// https://docs.discord.com/developers/components/reference#button for the buttons. Checked
// 2026-12-02.
export const DISCORD_LIMITS = {
  content: 2000,
  buttonsPerRow: 5,
  buttonLabel: 80,
  buttonUrl: 512,
  title: 256,
  description: 4096,
  fields: 25,
  fieldName: 256,
  fieldValue: 1024,
  footerText: 2048,
  authorName: 256,
  embedTotal: 6000,
} as const;

export interface EmbedField {
  readonly name: string;
  readonly value: string;
}

export interface Embed {
  readonly title: string;
  readonly url?: string;
  readonly color: number;
  readonly timestamp?: string;
  readonly author?: { readonly name: string; readonly icon_url?: string };
  readonly description?: string;
  readonly fields?: readonly EmbedField[];
  readonly footer?: { readonly text: string };
}

// A link button: it opens its URL and sends the app nothing.
export interface LinkButton {
  readonly type: 2;
  readonly style: 5;
  readonly label: string;
  readonly url: string;
  readonly emoji?: { readonly name: string };
}

export interface ActionRow {
  readonly type: 1;
  readonly components: readonly LinkButton[];
}

export interface WebhookPayload {
  readonly content?: string;
  readonly embeds: readonly [Embed];
  readonly components?: readonly [ActionRow];
  readonly allowed_mentions: { readonly parse: readonly [] };
}

export function embedLength(embed: Embed): number {
  return (
    embed.title.length +
    (embed.description?.length ?? 0) +
    (embed.author?.name.length ?? 0) +
    (embed.footer?.text.length ?? 0) +
    (embed.fields ?? []).reduce((total, field) => total + field.name.length + field.value.length, 0)
  );
}

// Every way the payload would break a Discord limit, empty when it would be accepted. Discord
// trims whitespace before measuring and rejects an empty required text, so a blank one counts.
export function limitViolations(payload: WebhookPayload): string[] {
  const [embed] = payload.embeds;
  const problems: string[] = [];
  const check = (what: string, value: string, limit: number, required: boolean): void => {
    if (value.length > limit) problems.push(`${what} is longer than ${limit}`);
    if (required && value.trim() === "") problems.push(`${what} is empty`);
  };
  check("title", embed.title, DISCORD_LIMITS.title, true);
  if (embed.description !== undefined) {
    check("description", embed.description, DISCORD_LIMITS.description, true);
  }
  if (payload.content !== undefined) {
    check("content", payload.content, DISCORD_LIMITS.content, true);
  }
  if (embed.author !== undefined) {
    check("author name", embed.author.name, DISCORD_LIMITS.authorName, true);
  }
  if (embed.footer !== undefined) {
    check("footer", embed.footer.text, DISCORD_LIMITS.footerText, true);
  }
  const fields = embed.fields ?? [];
  if (fields.length > DISCORD_LIMITS.fields) {
    problems.push(`more than ${DISCORD_LIMITS.fields} fields`);
  }
  for (const [index, field] of fields.entries()) {
    check(`field ${index} name`, field.name, DISCORD_LIMITS.fieldName, true);
    check(`field ${index} value`, field.value, DISCORD_LIMITS.fieldValue, true);
  }
  if (embedLength(embed) > DISCORD_LIMITS.embedTotal) {
    problems.push(`the embed is longer than ${DISCORD_LIMITS.embedTotal} in total`);
  }
  for (const row of payload.components ?? []) {
    if (row.components.length === 0) problems.push("a button row is empty");
    if (row.components.length > DISCORD_LIMITS.buttonsPerRow) {
      problems.push(`more than ${DISCORD_LIMITS.buttonsPerRow} buttons in a row`);
    }
    for (const [index, button] of row.components.entries()) {
      check(`button ${index} label`, button.label, DISCORD_LIMITS.buttonLabel, true);
      check(`button ${index} url`, button.url, DISCORD_LIMITS.buttonUrl, true);
    }
  }
  if (payload.allowed_mentions.parse.length > 0) problems.push("mentions are allowed");
  return problems;
}

// The renderers fit every payload to the limits; this is the last guard before a send, so a
// rendering bug fails the delivery instead of being sent and rejected.
export function assertWithinLimits(payload: WebhookPayload): void {
  const problems = limitViolations(payload);
  if (problems.length > 0) {
    throw new AppError("internal", `The Discord payload breaks a limit: ${problems.join("; ")}.`, {
      details: { problems },
    });
  }
}
