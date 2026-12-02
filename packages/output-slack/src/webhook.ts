import type { OutputContext } from "@tracker/engine";
import { AppError, isAppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import type { SlackPayload } from "./limits.ts";
import type { SlackTransport } from "./slack.ts";

const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const WEBHOOK_HOST = "hooks.slack.com";

export interface IncomingWebhookOptions {
  // The name of the secret that holds the webhook URL, read on every call.
  readonly webhookSecret: string;
}

// The webhook URL carries its token, so no error built here holds the URL or an error that could
// contain it: only the secret's name, the HTTP status and Slack's own error string.
async function webhookUrl(ctx: OutputContext, secretName: string): Promise<string> {
  let secret: string;
  try {
    secret = await ctx.secrets.get(secretName);
  } catch (error) {
    // Nothing has been sent, so a failure to read the secret is never an unknown outcome.
    if (isAppError(error)) {
      throw new AppError(error.code, `Cannot read the Slack webhook secret "${secretName}".`);
    }
    throw new AppError(
      "upstream_unavailable",
      `Cannot read the Slack webhook secret "${secretName}".`,
    );
  }
  const url = URL.parse(secret);
  if (
    url === null ||
    url.protocol !== "https:" ||
    url.hostname !== WEBHOOK_HOST ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    !url.pathname.startsWith("/services/")
  ) {
    throw new AppError("invalid_config", `The secret "${secretName}" is not a Slack webhook URL.`);
  }
  return url.href;
}

// Slack answers an error with a short string such as `invalid_payload` or `channel_not_found`.
async function slackError(response: Response): Promise<string | null> {
  const text = await response.text().catch(() => "");
  const trimmed = text.trim();
  return /^[a-z_]{1,64}$/u.test(trimmed) ? trimmed : null;
}

// Digits, not a word such as `Infinity`: only a number written out can overflow.
const DECIMAL = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/iu;

function retryAfterMs(header: string | null): number | null {
  const seconds = header === null || !DECIMAL.test(header) ? Number.NaN : Number(header);
  if (Number.isNaN(seconds) || seconds < 0) return null;
  // A wait too long to count in milliseconds is still a long wait; the engine caps it.
  return Math.min(Math.ceil(seconds * 1000), Number.MAX_SAFE_INTEGER);
}

// An answer that is not a success. The message was not posted, whatever the body says, so a body
// that cannot be read only loses detail.
async function rejection(response: Response, secretName: string): Promise<AppError> {
  const status = response.status;
  const details: Record<string, Json> = { status };
  const error = await slackError(response);
  if (error !== null) details["slackError"] = error;
  if (status === 429) {
    const delay = retryAfterMs(response.headers.get("retry-after"));
    if (delay !== null) details["retryAfterMs"] = delay;
    return new AppError("rate_limited", `Slack rate limited "${secretName}".`, { details });
  }
  if (status >= 500) {
    return new AppError("upstream_unavailable", `Slack answered ${status}.`, { details });
  }
  return new AppError("upstream_rejected", `Slack rejected the message with ${status}.`, {
    details,
  });
}

/**
 * A transport that posts to a Slack incoming webhook named by a secret. An incoming webhook
 * answers a plain `ok` and no message id, so the id it returns is always null.
 *
 * A failure before the request leaves is permanent or retryable as its cause says. Once the
 * request may have reached Slack, only an answer settles the outcome: a 429 or 5xx is retryable,
 * any other non-success is permanent, and no answer is `outcome_unknown`.
 */
export function incomingWebhook(options: IncomingWebhookOptions): SlackTransport {
  const secretName = options.webhookSecret;
  return async (payload: SlackPayload, ctx: OutputContext) => {
    const url = await webhookUrl(ctx, secretName);
    let response: Response;
    try {
      response = await ctx.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        // The URL carries the webhook token, so it must never be replayed to wherever a redirect
        // points.
        redirect: "error",
        timeoutMs: TIMEOUT_MS,
        maxBytes: MAX_RESPONSE_BYTES,
      });
    } catch (error) {
      // The guard refuses a blocked address before connecting; nothing else proves nothing was
      // sent.
      if (isAppError(error) && error.code === "address_blocked") {
        throw new AppError(
          "address_blocked",
          `The Slack webhook address in "${secretName}" is blocked.`,
        );
      }
      // The guard refuses a redirect it was told not to follow; an answer that redirects did not
      // post the message.
      if (isAppError(error) && error.code === "upstream_rejected") {
        throw new AppError("upstream_rejected", `Slack redirected the webhook "${secretName}".`);
      }
      throw new AppError(
        "outcome_unknown",
        `The Slack message to "${secretName}" may have been posted, but no answer came back.`,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw await rejection(response, secretName);
    }
    void response.body?.cancel().catch(() => undefined);
    return null;
  };
}
