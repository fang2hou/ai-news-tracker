import assert from "node:assert/strict";
import { test } from "node:test";

import type { GuardedFetchInit, OutputContext, OutputMessage } from "@tracker/engine";
import { AppError, consoleLogger } from "@tracker/kernel";
import { pack } from "@tracker/locale";

import { discord } from "./discord.ts";

const TOKEN = "s3cr3t-T0KEN-abcdefghijklmnop";
const WEBHOOK = `https://discord.com/api/webhooks/123/${TOKEN}`;

interface Call {
  readonly url: string;
  readonly init: GuardedFetchInit | undefined;
}

type Answer = (call: Call) => Promise<Response> | Response;

function context(answer: Answer, secrets: Record<string, string> = { DISCORD_NEWS: WEBHOOK }) {
  const calls: Call[] = [];
  const lines: string[] = [];
  const ctx: OutputContext = {
    now: () => Date.UTC(2026, 11, 1),
    locale: pack("en"),
    fetch: async (url, init) => {
      const call = { url, init };
      calls.push(call);
      return answer(call);
    },
    secrets: {
      get: async (name) => {
        const value = secrets[name];
        if (value === undefined) throw new AppError("secret_missing", `No secret "${name}".`);
        return value;
      },
    },
    log: consoleLogger({ level: "debug", write: (_level, line) => lines.push(line) }),
  };
  return { ctx, calls, lines };
}

const message: OutputMessage = {
  entry: {
    id: "e1",
    source: "changelog",
    url: "https://example.com/entry",
    title: "Entry",
    tags: [],
    publishedAt: null,
  },
  document: {
    headline: "Headline",
    summary: "Summary",
    blocks: [],
    links: { source: "https://example.com/a" },
  },
  tier: 3,
  detailUrl: "https://news.example.org/e/e1",
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const output = discord({ webhookSecret: "DISCORD_NEWS" });

async function failure(answer: Answer, secrets?: Record<string, string>): Promise<AppError> {
  const { ctx, lines } = context(answer, secrets);
  const error: unknown = await output.send(message, ctx).then(
    () => assert.fail("expected a failure"),
    (caught: unknown) => caught,
  );
  assert.ok(error instanceof AppError);
  assertNoSecret(error, lines);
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
  const { ctx, calls, lines } = context(() => json(200, { id: "1234567890" }));
  const result = await output.send(message, ctx);
  assert.deepEqual(result, { providerMessageId: "1234567890" });
  const [call] = calls;
  assert.ok(call !== undefined);
  assert.equal(call.url, `${WEBHOOK}?wait=true`);
  assert.equal(call.init?.method, "POST");
  assert.equal(call.init?.headers?.["content-type"], "application/json");
  const body = JSON.parse(call.init?.body ?? "") as {
    embeds: { title: string }[];
    allowed_mentions: unknown;
  };
  assert.equal(body.embeds[0]?.title, "Headline");
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  for (const line of lines) assert.ok(!line.includes(TOKEN), line);
});

test("an existing thread_id on the webhook is kept", async () => {
  const { ctx, calls } = context(() => json(200, { id: "1" }), {
    DISCORD_NEWS: `${WEBHOOK}?thread_id=9`,
  });
  await output.send(message, ctx);
  assert.equal(calls[0]?.url, `${WEBHOOK}?thread_id=9&wait=true`);
});

test("the secret is read by name on every call", async () => {
  const secrets: Record<string, string> = { DISCORD_NEWS: WEBHOOK };
  const { ctx, calls } = context(() => json(200, { id: "1" }), secrets);
  await output.send(message, ctx);
  secrets["DISCORD_NEWS"] = "https://discord.com/api/webhooks/456/other-token";
  await output.send(message, ctx);
  assert.deepEqual(
    calls.map((call) => new URL(call.url).pathname),
    ["/api/webhooks/123/" + TOKEN, "/api/webhooks/456/other-token"],
  );
});

test("a missing secret or a webhook that is not Discord's fails permanently before sending", async () => {
  const missing = await failure(() => assert.fail("must not send"), {});
  assert.equal(missing.code, "secret_missing");
  assert.equal(missing.kind, "permanent");
  for (const url of [
    `http://discord.com/api/webhooks/1/${TOKEN}`,
    `https://evil.example/api/webhooks/1/${TOKEN}`,
    `https://discord.com.evil.example/api/webhooks/1/${TOKEN}`,
    `https://discord.com/api/users/${TOKEN}`,
    `https://user:pw@discord.com/api/webhooks/1/${TOKEN}`,
    TOKEN,
  ]) {
    const error = await failure(() => assert.fail("must not send"), { DISCORD_NEWS: url });
    assert.equal(error.code, "invalid_config", url);
    assert.equal(error.kind, "permanent");
  }
});

test("a 4xx other than 429 is permanent", async () => {
  for (const status of [400, 401, 403, 404, 413]) {
    const error = await failure(() => json(status, { code: 50_035, message: "Invalid Form Body" }));
    assert.equal(error.code, "upstream_rejected");
    assert.equal(error.kind, "permanent");
    assert.equal(error.details?.["status"], status);
    assert.equal(error.details?.["discordCode"], 50_035);
  }
  const redirect = await failure(() => new Response(null, { status: 302 }));
  assert.equal(redirect.kind, "permanent");
});

test("a 429 is retryable and carries Discord's delay", async () => {
  const fromBody = await failure(() =>
    json(
      429,
      { message: "rate limited", retry_after: 1.234, global: false },
      { "retry-after": "2" },
    ),
  );
  assert.equal(fromBody.code, "rate_limited");
  assert.equal(fromBody.kind, "retryable");
  assert.equal(fromBody.details?.["retryAfterMs"], 1234);

  const fromHeader = await failure(
    () => new Response("<html>slow down</html>", { status: 429, headers: { "retry-after": "65" } }),
  );
  assert.equal(fromHeader.kind, "retryable");
  assert.equal(fromHeader.details?.["retryAfterMs"], 65_000);

  const none = await failure(() => new Response("", { status: 429 }));
  assert.equal(none.kind, "retryable");
  assert.equal(none.details?.["retryAfterMs"], undefined);
});

test("a 5xx is retryable", async () => {
  for (const status of [500, 502, 503, 504]) {
    const error = await failure(() => new Response("bad gateway", { status }));
    assert.equal(error.code, "upstream_unavailable");
    assert.equal(error.kind, "retryable");
  }
});

test("no usable answer after sending is ambiguous, never retryable", async () => {
  const thrown = [
    new AppError("timeout", `Timed out fetching ${WEBHOOK}`),
    new AppError("upstream_unavailable", `Connection reset for ${WEBHOOK}`, {
      details: { url: WEBHOOK },
    }),
    new TypeError(`fetch failed: ${WEBHOOK}`),
  ];
  for (const cause of thrown) {
    const error = await failure(() => {
      throw cause;
    });
    assert.equal(error.code, "outcome_unknown");
    assert.equal(error.kind, "ambiguous");
  }
  const answers: Answer[] = [
    () => new Response("not json", { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => json(200, { nope: true }),
    () => json(200, { id: 123 }),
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
  const error = await failure(() => {
    throw new AppError("address_blocked", `Blocked ${WEBHOOK}`);
  });
  assert.equal(error.code, "address_blocked");
  assert.equal(error.kind, "permanent");
});

test("a card that would break a limit is never sent", async () => {
  const { ctx, calls } = context(() => json(200, { id: "1" }));
  const broken: OutputMessage = { ...message, detailUrl: "not a url" };
  await assert.rejects(output.send(broken, ctx), { code: "invalid_data" });
  assert.equal(calls.length, 0);
});

test("notice posts a plain maintainer card to the same webhook", async () => {
  const { ctx, calls, lines } = context(() => json(200, { id: "9" }));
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
  for (const line of lines) assert.ok(!line.includes(TOKEN), line);

  const failed = context(() => new Response("", { status: 503 }));
  await assert.rejects(
    output.notice({ title: "x", body: "y", severity: "recovered" }, failed.ctx),
    { kind: "retryable" },
  );
});
