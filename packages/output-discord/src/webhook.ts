import type { OutputContext } from "@tracker/engine";
import { AppError, isAppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import type { WebhookPayload } from "./limits.ts";

const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
// The webhook path, with or without an API version; Discord hands out URLs without one.
const WEBHOOK_PATH = /^\/api(?:\/v\d{1,2})?\/webhooks\/(.+)$/u;
// Discord routes a path without a version to its default, a deprecated version that does not
// document `with_components`, so every request names this one.
const API_VERSION = 10;

const WEBHOOK_HOSTS = new Set([
  "discord.com",
  "ptb.discord.com",
  "canary.discord.com",
  "discordapp.com",
]);

// The webhook URL carries its token, so no error built here holds the URL or an error that could
// contain it: only the secret's name, the HTTP status and Discord's own error code.
async function webhookUrl(ctx: OutputContext, secretName: string): Promise<string> {
  let secret: string;
  try {
    secret = await ctx.secrets.get(secretName);
  } catch (error) {
    // Nothing has been sent, so a failure to read the secret is never an unknown outcome.
    if (isAppError(error)) {
      throw new AppError(error.code, `Cannot read the Discord webhook secret "${secretName}".`);
    }
    throw new AppError(
      "upstream_unavailable",
      `Cannot read the Discord webhook secret "${secretName}".`,
    );
  }
  const url = URL.parse(secret);
  const path = url === null ? null : WEBHOOK_PATH.exec(url.pathname);
  if (
    url === null ||
    url.protocol !== "https:" ||
    !WEBHOOK_HOSTS.has(url.hostname) ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.hash !== "" ||
    path === null
  ) {
    throw new AppError(
      "invalid_config",
      `The secret "${secretName}" is not a Discord webhook URL.`,
    );
  }
  url.pathname = `/api/v${API_VERSION}/webhooks/${path[1] ?? ""}`;
  // Discord then answers only once the message is stored, with the message itself: its id is
  // recorded on the delivery, and without it a message Discord failed to save still answers 204.
  url.searchParams.set("wait", "true");
  // A webhook no application owns silently drops a message's components, its link buttons, unless
  // the request asks to keep them. Discord still answers with success.
  url.searchParams.set("with_components", "true");
  return url.href;
}

async function readJson(response: Response): Promise<unknown> {
  return JSON.parse(await response.text()) as unknown;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? (Reflect.get(value, key) as unknown)
    : undefined;
}

// Digits, not a word such as `Infinity`: only a number written out can overflow.
const DECIMAL = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/iu;

// Discord gives the wait as `retry_after` in seconds, with decimals, and in a `Retry-After`
// header in whole seconds.
function retryAfterMs(body: unknown, header: string | null): number | null {
  const fromBody = field(body, "retry_after");
  const seconds =
    typeof fromBody === "number"
      ? fromBody
      : header === null || !DECIMAL.test(header)
        ? Number.NaN
        : Number(header);
  if (Number.isNaN(seconds) || seconds < 0) return null;
  // A wait too long to count in milliseconds is still a long wait; the engine caps it.
  return Math.min(Math.ceil(seconds * 1000), Number.MAX_SAFE_INTEGER);
}

// An answer that is not a success. The message was not created, whatever the body says, so a
// body that cannot be read only loses detail.
async function rejection(response: Response, secretName: string): Promise<AppError> {
  const body = await readJson(response).catch(() => undefined);
  const status = response.status;
  const details: Record<string, Json> = { status };
  const code = field(body, "code");
  if (typeof code === "number") details["discordCode"] = code;
  if (status === 429) {
    const delay = retryAfterMs(body, response.headers.get("retry-after"));
    if (delay !== null) details["retryAfterMs"] = delay;
    return new AppError("rate_limited", `Discord rate limited "${secretName}".`, { details });
  }
  if (status >= 500) {
    return new AppError("upstream_unavailable", `Discord answered ${status}.`, { details });
  }
  return new AppError("upstream_rejected", `Discord rejected the message with ${status}.`, {
    details,
  });
}

function unknownOutcome(secretName: string, reason: string): AppError {
  return new AppError(
    "outcome_unknown",
    `The Discord message to "${secretName}" may have been posted, but ${reason}.`,
  );
}

/**
 * Posts one payload to the webhook named by `secretName` and returns the created message id.
 *
 * A failure before the request leaves is permanent or retryable as its cause says. Once the
 * request may have reached Discord, only an answer settles the outcome: a 429 or 5xx is
 * retryable, any other non-success is permanent, and no usable answer is `outcome_unknown`.
 */
export async function postWebhook(
  ctx: OutputContext,
  secretName: string,
  payload: WebhookPayload,
): Promise<string> {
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
    // The guard refuses a blocked address before connecting; nothing else proves nothing was sent.
    if (isAppError(error) && error.code === "address_blocked") {
      throw new AppError(
        "address_blocked",
        `The Discord webhook address in "${secretName}" is blocked.`,
      );
    }
    // The guard refuses a redirect it was told not to follow; an answer that redirects did not
    // create the message.
    if (isAppError(error) && error.code === "upstream_rejected") {
      throw new AppError("upstream_rejected", `Discord redirected the webhook "${secretName}".`);
    }
    throw unknownOutcome(secretName, "no answer came back");
  }
  if (response.status < 200 || response.status >= 300) {
    throw await rejection(response, secretName);
  }
  let body: unknown;
  try {
    body = await readJson(response);
  } catch {
    throw unknownOutcome(secretName, "its answer could not be read");
  }
  const id = field(body, "id");
  if (typeof id !== "string" || !/^\d{1,32}$/u.test(id)) {
    throw unknownOutcome(secretName, "its answer carried no message id");
  }
  return id;
}
