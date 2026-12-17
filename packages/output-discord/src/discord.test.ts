import assert from "node:assert/strict";
import { test } from "node:test";

import type { OutputContext, OutputMessage } from "@tracker/engine";
import { memorySecrets } from "@tracker/engine/memory";
import { fakeFetch, recordingLogger } from "@tracker/engine/testing";
import type { CannedResponse, FetchCall } from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import { pack } from "@tracker/locale";

import { discord } from "./discord.ts";

const TOKEN = "not-a-real-token-for-tests";
const WEBHOOK = `https://discord.com/api/webhooks/123/${TOKEN}`;

const POST_URL = `https://discord.com/api/v10/webhooks/123/${TOKEN}?wait=true&with_components=true`;

// A canned answer, or a function for what the canned fake cannot express: a body that fails
// while it is read, or an error that is not an AppError.
type Answer = CannedResponse | AppError | ((call: FetchCall) => Response);

function context(
  answer: Answer,
  secrets: OutputContext["secrets"] = memorySecrets({ DISCORD_NEWS: WEBHOOK }),
) {
  const canned = typeof answer === "function" ? null : fakeFetch().on(POST_URL, answer);
  const custom: FetchCall[] = [];
  const log = recordingLogger();
  const ctx: OutputContext = {
    now: () => Date.UTC(2026, 11, 1),
    locale: pack("en"),
    fetch:
      canned ??
      (async (url, init) => {
        custom.push({ url, init });
        return typeof answer === "function" ? answer({ url, init }) : assert.fail();
      }),
    secrets,
    log,
  };
  const lines = (): string[] => log.records.map((record) => JSON.stringify(record));
  return { ctx, calls: canned?.calls ?? custom, lines };
}

const never: Answer = () => assert.fail("must not send");

const message: OutputMessage = {
  entry: {
    id: "e1",
    source: "changelog",
    url: "https://example.com/entry",
    title: "Entry",
    tags: [],
    publishedAt: null,
  },
  origin: { name: "Tool", iconUrl: null },
  document: {
    headline: "Headline",
    summary: "Summary",
    blocks: [],
    links: { source: "https://example.com/a" },
  },
  tier: 3,
  detailUrl: "https://news.example.org/e/e1",
  updated: false,
};

const output = discord({ webhookSecret: "DISCORD_NEWS" });

async function failure(answer: Answer, secrets?: OutputContext["secrets"]): Promise<AppError> {
  const { ctx, lines } = context(answer, secrets);
  const error: unknown = await output.send(message, ctx).then(
    () => assert.fail("expected a failure"),
    (caught: unknown) => caught,
  );
  assert.ok(error instanceof AppError);
  assertNoSecret(error, lines());
  return error;
}

// The token must not appear anywhere an operator could read it.
function assertNoSecret(error: AppError, lines: readonly string[]): void {
  let current: unknown = error;
  while (current instanceof Error) {
    assert.ok(!current.message.includes(TOKEN), current.message);
    assert.ok(!String(current.stack).includes(TOKEN));
    if (current instanceof AppError)
      assert.ok(!JSON.stringify(current.details ?? {}).includes(TOKEN));
    current = current.cause;
  }
  for (const line of lines) assert.ok(!line.includes(TOKEN), line);
}

test("send posts the card and returns the created message id", async () => {
  const { ctx, calls, lines } = context({ json: { id: "1234567890" } });
  const result = await output.send(message, ctx);
  assert.deepEqual(result, { providerMessageId: "1234567890" });
  const [call] = calls;
  assert.ok(call !== undefined);
  assert.equal(call.url, POST_URL);
  assert.equal(call.init?.method, "POST");
  assert.equal(call.init?.headers?.["content-type"], "application/json");
  const body = JSON.parse(call.init?.body ?? "") as {
    embeds: { title: string }[];
    allowed_mentions: unknown;
  };
  assert.equal(body.embeds[0]?.title, "Headline");
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  for (const line of lines()) assert.ok(!line.includes(TOKEN), line);
});

test("an existing thread_id on the webhook is kept", async () => {
  const { ctx, calls } = context(
    () => Response.json({ id: "1" }),
    memorySecrets({ DISCORD_NEWS: `${WEBHOOK}?thread_id=9` }),
  );
  await output.send(message, ctx);
  assert.equal(
    calls[0]?.url,
    `https://discord.com/api/v10/webhooks/123/${TOKEN}?thread_id=9&wait=true&with_components=true`,
  );
});

test("every request names API v10, waits for the stored message and keeps the buttons", async () => {
  for (const secret of [WEBHOOK, `https://discord.com/api/v9/webhooks/123/${TOKEN}`]) {
    const { ctx, calls } = context(
      () => Response.json({ id: "1" }),
      memorySecrets({ DISCORD_NEWS: secret }),
    );
    await output.send(message, ctx);
    const url = new URL(calls[0]?.url ?? "");
    // Without a version, Discord routes to a deprecated default that does not document
    // `with_components`.
    assert.equal(url.pathname, `/api/v10/webhooks/123/${TOKEN}`, secret);
    // Without it, a webhook no application owns drops the link buttons and still answers success.
    assert.equal(url.searchParams.get("with_components"), "true", secret);
    // Without it, Discord answers 204 with no message id, even for a message it did not save.
    assert.equal(url.searchParams.get("wait"), "true", secret);
  }
});

test("an update posted anew says so above the card", async () => {
  const { ctx, calls } = context(() => Response.json({ id: "1" }));
  await output.send({ ...message, updated: true }, ctx);
  const body = JSON.parse(calls[0]?.init?.body ?? "") as Record<string, unknown>;
  assert.equal(body["content"], "🔄 Updated");
});

test("the secret is read by name on every call", async () => {
  const secrets: Record<string, string> = { DISCORD_NEWS: WEBHOOK };
  const { ctx, calls } = context(() => Response.json({ id: "1" }), {
    get: async (name) => secrets[name] ?? assert.fail(name),
  });
  await output.send(message, ctx);
  secrets["DISCORD_NEWS"] = "https://discord.com/api/webhooks/456/other-token";
  await output.send(message, ctx);
  assert.deepEqual(
    calls.map((call) => new URL(call.url).pathname),
    ["/api/v10/webhooks/123/" + TOKEN, "/api/v10/webhooks/456/other-token"],
  );
});

test("a missing secret or a webhook that is not Discord's fails permanently before sending", async () => {
  const missing = await failure(never, memorySecrets());
  assert.equal(missing.code, "secret_missing");
  assert.equal(missing.kind, "permanent");
  for (const url of [
    `http://discord.com/api/webhooks/1/${TOKEN}`,
    `https://evil.example/api/webhooks/1/${TOKEN}`,
    `https://discord.com.evil.example/api/webhooks/1/${TOKEN}`,
    `https://discord.com/api/users/${TOKEN}`,
    `https://discord.com/api/vx/webhooks/1/${TOKEN}`,
    `https://user:pw@discord.com/api/webhooks/1/${TOKEN}`,
    TOKEN,
  ]) {
    const error = await failure(never, memorySecrets({ DISCORD_NEWS: url }));
    assert.equal(error.code, "invalid_config", url);
    assert.equal(error.kind, "permanent");
  }
});

test("a 4xx other than 429 is permanent", async () => {
  for (const status of [400, 401, 403, 404, 413]) {
    const error = await failure({ status, json: { code: 50_035, message: "Invalid Form Body" } });
    assert.equal(error.code, "upstream_rejected");
    assert.equal(error.kind, "permanent");
    assert.equal(error.details?.["status"], status);
    assert.equal(error.details?.["discordCode"], 50_035);
  }
  const redirect = await failure({ status: 302 });
  assert.equal(redirect.kind, "permanent");
});

test("a 429 is retryable and carries Discord's delay", async () => {
  const fromBody = await failure({
    status: 429,
    json: { message: "rate limited", retry_after: 1.234, global: false },
    headers: { "retry-after": "2" },
  });
  assert.equal(fromBody.code, "rate_limited");
  assert.equal(fromBody.kind, "retryable");
  assert.equal(fromBody.details?.["retryAfterMs"], 1234);

  const fromHeader = await failure({
    status: 429,
    body: "<html>slow down</html>",
    headers: { "retry-after": "65" },
  });
  assert.equal(fromHeader.kind, "retryable");
  assert.equal(fromHeader.details?.["retryAfterMs"], 65_000);

  const named = await failure({ status: 429, headers: { "retry-after": "Infinity" } });
  assert.equal(named.details?.["retryAfterMs"], undefined);

  for (const body of ['{"retry_after":1e306}', '{"retry_after":1e309}']) {
    const huge = await failure({ status: 429, body, headers: { "retry-after": "2" } });
    assert.equal(huge.details?.["retryAfterMs"], Number.MAX_SAFE_INTEGER);
  }

  const none = await failure({ status: 429 });
  assert.equal(none.kind, "retryable");
  assert.equal(none.details?.["retryAfterMs"], undefined);
});

test("a 5xx is retryable", async () => {
  for (const status of [500, 502, 503, 504]) {
    const error = await failure({ status, body: "bad gateway" });
    assert.equal(error.code, "upstream_unavailable");
    assert.equal(error.kind, "retryable");
  }
});

test("no usable answer after sending is ambiguous, never retryable", async () => {
  const thrown: Answer[] = [
    new AppError("timeout", `Timed out fetching ${WEBHOOK}`),
    new AppError("upstream_unavailable", `Connection reset for ${WEBHOOK}`, {
      details: { url: WEBHOOK },
    }),
    () => {
      throw new TypeError(`fetch failed: ${WEBHOOK}`);
    },
  ];
  for (const answer of thrown) {
    const error = await failure(answer);
    assert.equal(error.code, "outcome_unknown");
    assert.equal(error.kind, "ambiguous");
  }
  const answers: Answer[] = [
    { body: "not json" },
    { status: 204 },
    { json: { nope: true } },
    { json: { id: 123 } },
    () => {
      const body = new ReadableStream({
        pull: (controller) =>
          controller.error(new AppError("response_too_large", `Too large ${WEBHOOK}`)),
      });
      return new Response(body, { status: 200 });
    },
  ];
  for (const answer of answers) {
    const error = await failure(answer);
    assert.equal(error.kind, "ambiguous");
  }
});

test("a blocked address stays permanent: the guard refused before connecting", async () => {
  const error = await failure(new AppError("address_blocked", `Blocked ${WEBHOOK}`));
  assert.equal(error.code, "address_blocked");
  assert.equal(error.kind, "permanent");
});

test("a redirect is refused, never followed with the token, and is permanent", async () => {
  const { ctx, calls, lines } = context({
    status: 307,
    headers: { location: "https://elsewhere.example.com/collect" },
  });
  const error: unknown = await output.send(message, ctx).then(
    () => assert.fail("expected a failure"),
    (caught: unknown) => caught,
  );
  assert.ok(error instanceof AppError);
  assert.equal(error.code, "upstream_rejected");
  assert.equal(error.kind, "permanent");
  assert.equal(error.cause, undefined);
  assertNoSecret(error, lines());
  assert.deepEqual(
    calls.map((call) => [call.url, call.init?.redirect]),
    [[POST_URL, "error"]],
  );
});

test("a card that would break a limit is never sent", async () => {
  const { ctx, calls } = context({ json: { id: "1" } });
  const broken: OutputMessage = { ...message, detailUrl: "not a url" };
  await assert.rejects(output.send(broken, ctx), { code: "invalid_data" });
  assert.equal(calls.length, 0);
});

test("notice posts a plain maintainer card to the same webhook", async () => {
  const { ctx, calls, lines } = context({ json: { id: "9" } });
  assert.ok(output.notice !== undefined);
  await output.notice({ title: "Poll failing", body: "hn: timeout", severity: "problem" }, ctx);
  const body = JSON.parse(calls[0]?.init?.body ?? "") as {
    embeds: { title: string; description: string; url?: string }[];
    allowed_mentions: unknown;
  };
  assert.equal(body.embeds[0]?.title, "🚨 Poll failing");
  assert.equal(body.embeds[0]?.description, "hn: timeout");
  assert.equal(body.embeds[0]?.url, undefined);
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  for (const line of lines()) assert.ok(!line.includes(TOKEN), line);

  const failed = context({ status: 503 });
  await assert.rejects(
    output.notice({ title: "x", body: "y", severity: "recovered" }, failed.ctx),
    { kind: "retryable" },
  );
});

test("digest posts the issue as one message and returns the created message id", async () => {
  const { ctx, calls, lines } = context({ json: { id: "987" } });
  const result = await output.digest?.(
    {
      digest: { id: "daily", title: "Daily" },
      window: { key: "2026-12-17", windowStart: 0, windowEnd: Date.UTC(2026, 11, 16, 22, 30) },
      timeZone: "Asia/Tokyo",
      headline: "Headline",
      lede: null,
      sections: [{ heading: "Tools", paragraphs: [{ text: "Text.", links: [] }] }],
      url: "https://news.example.org/d/daily/2026-12-17",
    },
    ctx,
  );
  assert.deepEqual(result, { providerMessageId: "987" });
  const body = JSON.parse(calls[0]?.init?.body ?? "") as { embeds: { title: string }[] };
  assert.equal(body.embeds[0]?.title, "Daily · Thu, Dec 17");
  for (const line of lines()) assert.ok(!line.includes(TOKEN), line);
});
