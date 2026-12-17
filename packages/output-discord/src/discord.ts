import type { Output } from "@tracker/engine";

import { renderIssue } from "./issue.ts";
import { assertWithinLimits } from "./limits.ts";
import { renderCard, renderNotice } from "./render.ts";
import { postWebhook } from "./webhook.ts";

export interface DiscordOptions {
  // The name of the secret that holds the webhook URL, read on every call.
  readonly webhookSecret: string;
}

export function discord(options: DiscordOptions): Output {
  const secret = options.webhookSecret;
  return {
    id: "discord",
    async send(message, ctx) {
      const payload = renderCard(message, ctx.locale);
      assertWithinLimits(payload);
      const providerMessageId = await postWebhook(ctx, secret, payload);
      ctx.log.info("discord.sent", { entry: message.entry.id, providerMessageId });
      return { providerMessageId };
    },
    async digest(message, ctx) {
      const payload = renderIssue(message, ctx.locale);
      assertWithinLimits(payload);
      const providerMessageId = await postWebhook(ctx, secret, payload);
      ctx.log.info("discord.issue_sent", { digest: message.digest.id, providerMessageId });
      return { providerMessageId };
    },
    async notice(notice, ctx) {
      const payload = renderNotice(notice, ctx.now());
      assertWithinLimits(payload);
      const providerMessageId = await postWebhook(ctx, secret, payload);
      ctx.log.info("discord.notice_sent", { severity: notice.severity, providerMessageId });
    },
  };
}
