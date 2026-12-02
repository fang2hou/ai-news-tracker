import type { Output, OutputContext } from "@tracker/engine";
import { AppError, isAppError } from "@tracker/kernel";

import { assertWithinLimits } from "./limits.ts";
import type { SlackPayload } from "./limits.ts";
import { renderMessage, renderNotice } from "./render.ts";

/**
 * Delivers one rendered payload and returns the message id, or null when the channel gives none.
 * It throws an `AppError` whose code says what is known: a failure that proves nothing was posted
 * is permanent or retryable, and one that leaves it open is `outcome_unknown`. Anything else it
 * throws is taken as `outcome_unknown`, so a message is never posted twice.
 */
export type SlackTransport = (payload: SlackPayload, ctx: OutputContext) => Promise<string | null>;

export interface SlackOptions {
  readonly transport: SlackTransport;
  // Whether a message sits in one container block. On by default; `false` sends the same blocks
  // without the frame, for a workspace or webhook that refuses the container.
  readonly container?: boolean;
}

async function deliver(
  transport: SlackTransport,
  payload: SlackPayload,
  ctx: OutputContext,
): Promise<string | null> {
  try {
    return await transport(payload, ctx);
  } catch (error) {
    if (isAppError(error)) throw error;
    throw new AppError(
      "outcome_unknown",
      "The Slack transport failed without saying whether the message was posted.",
    );
  }
}

/** A Slack output: the renderer and its limits here, the delivery in the given transport. */
export function slack(options: SlackOptions): Output {
  const { transport } = options;
  const render = { container: options.container ?? true };
  return {
    id: "slack",
    async send(message, ctx) {
      const payload = renderMessage(message, ctx.locale, render);
      assertWithinLimits(payload);
      const providerMessageId = await deliver(transport, payload, ctx);
      ctx.log.info("slack.sent", { entry: message.entry.id, providerMessageId });
      return { providerMessageId };
    },
    async notice(notice, ctx) {
      const payload = renderNotice(notice, ctx.now());
      assertWithinLimits(payload);
      const providerMessageId = await deliver(transport, payload, ctx);
      ctx.log.info("slack.notice_sent", { severity: notice.severity, providerMessageId });
    },
  };
}
