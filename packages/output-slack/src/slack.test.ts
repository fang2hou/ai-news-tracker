import assert from "node:assert/strict";
import { test } from "node:test";

import type { OutputContext, OutputMessage } from "@tracker/engine";
import { memorySecrets } from "@tracker/engine/memory";
import { fakeFetch, recordingLogger } from "@tracker/engine/testing";
import type { CannedResponse, FetchCall } from "@tracker/engine/testing";
import { AppError, isAppError } from "@tracker/kernel";
import { pack } from "@tracker/locale";

import type { SlackPayload } from "./limits.ts";
import { slack } from "./slack.ts";
import type { SlackTransport } from "./slack.ts";
import { incomingWebhook } from "./webhook.ts";

const TOKEN = "not-a-real-token-for-tests";
const WEBHOOK = `https://hooks.slack.com/services/T0001/B0002/${TOKEN}`;

type Answer = CannedResponse | AppError | ((call: FetchCall) => Response);

function context(
  answer: Answer,
  secrets: OutputContext["secrets"] = memorySecrets({ SLACK_NEWS: WEBHOOK }),
) {
  const canned = typeof answer === "function" ? null : fakeFetch().on(WEBHOOK, answer);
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

const webhook = slack({ transport: incomingWebhook({ webhookSecret: "SLACK_NEWS" }) });

async function failure(answer: Answer, secrets?: OutputContext["secrets"]): Promise<AppError> {
  const { ctx, lines } = context(answer, secrets);
  const error: unknown = await webhook.send(message, ctx).then(
    () => assert.fail("must fail"),
    (caught: unknown) => caught,
  );
  assert.ok(isAppError(error));
  const told = JSON.stringify({ message: error.message, details: error.details, lines: lines() });
  assert.ok(!told.includes(TOKEN), told);
  assert.equal(error.cause, undefined);
  return error;
}

test("a message is posted once to the webhook as JSON, refusing redirects, with no id back", async () => {
  const { ctx, calls, lines } = context({ body: "ok" });
  assert.deepEqual(await webhook.send(message, ctx), { providerMessageId: null });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call?.url, WEBHOOK);
  assert.equal(call?.init?.method, "POST");
  assert.equal(call?.init?.redirect, "error");
  assert.equal(call?.init?.headers?.["content-type"], "application/json");
  const payload = JSON.parse(call?.init?.body ?? "") as SlackPayload;
  assert.equal(payload.text, "Headline\nSummary");
  assert.equal(payload.unfurl_links, false);
  assert.equal(payload.blocks[0]?.type, "container");
  assert.ok(lines().some((line) => line.includes("slack.sent")));
  assert.ok(!lines().join("").includes(TOKEN));
});

test("a notice goes through the same transport", async () => {
  const { ctx, calls } = context({ body: "ok" });
  await webhook.notice?.({ title: "Down", body: "Details", severity: "problem" }, ctx);
  const payload = JSON.parse(calls[0]?.init?.body ?? "") as SlackPayload;
  assert.equal(payload.text, "🚨 Down");
});

function never(): Response {
  return assert.fail("must not send");
}

test("a secret that is missing or not a Slack webhook fails before anything is sent", async () => {
  assert.equal((await failure(never, memorySecrets({}))).code, "secret_missing");
  for (const bad of [
    "http://hooks.slack.com/services/T/B/x",
    "https://hooks.slack.com.evil.example/services/T/B/x",
    "https://hooks.slack.com:8443/services/T/B/x",
    "https://u:p@hooks.slack.com/services/T/B/x",
    "https://hooks.slack.com/other/T/B/x",
    "https://hooks.slack.com/services/T/B/x?y=1",
    "not a url",
  ]) {
    const error = await failure(never, memorySecrets({ SLACK_NEWS: bad }));
    assert.equal(error.code, "invalid_config", bad);
  }
});

test("Slack's answers map to retryable, permanent or unknown outcomes", async () => {
  const limited = await failure({
    status: 429,
    headers: { "retry-after": "3" },
    body: "rate_limited",
  });
  assert.equal(limited.code, "rate_limited");
  assert.equal(limited.details?.["retryAfterMs"], 3000);
  for (const header of ["1e306", "1e309"]) {
    const huge = await failure({ status: 429, headers: { "retry-after": header } });
    assert.equal(huge.details?.["retryAfterMs"], Number.MAX_SAFE_INTEGER);
  }
  const named = await failure({ status: 429, headers: { "retry-after": "Infinity" } });
  assert.equal(named.details?.["retryAfterMs"], undefined);
  const down = await failure({ status: 500, body: "rollup_error" });
  assert.equal(down.code, "upstream_unavailable");
  assert.equal(down.details?.["slackError"], "rollup_error");
  for (const [status, body] of [
    [400, "invalid_payload"],
    [403, "action_prohibited"],
    [404, "channel_not_found"],
    [410, "channel_is_archived"],
  ] as const) {
    const error = await failure({ status, body });
    assert.equal(error.code, "upstream_rejected");
    assert.deepEqual(error.details, { status, slackError: body });
  }
  // A workspace that refuses a block answers `invalid_blocks`: a permanent failure the engine
  // records as the output's incident, which reaches the maintainer and never the news channel.
  const refused = await failure({ status: 400, body: "invalid_blocks" });
  assert.equal(refused.code, "upstream_rejected");
  assert.equal(refused.kind, "permanent");
  assert.deepEqual(refused.details, { status: 400, slackError: "invalid_blocks" });
  const odd = await failure({ status: 400, body: `<html>${TOKEN}</html>` });
  assert.deepEqual(odd.details, { status: 400 });
});

test("the guard's refusals are permanent and a lost answer is unknown", async () => {
  const blocked = new AppError("address_blocked", `blocked ${WEBHOOK}`);
  assert.equal((await failure(blocked)).code, "address_blocked");
  const redirected = new AppError("upstream_rejected", `redirect from ${WEBHOOK}`);
  assert.equal((await failure(redirected)).code, "upstream_rejected");
  for (const lost of [
    new AppError("timeout", `timed out ${WEBHOOK}`),
    new AppError("upstream_unavailable", "reset"),
  ]) {
    assert.equal((await failure(lost)).code, "outcome_unknown");
  }
});

test("an injected transport gets the payload and the context, and its id is kept", async () => {
  const seen: SlackPayload[] = [];
  const transport: SlackTransport = async (payload, ctx) => {
    seen.push(payload);
    assert.equal(ctx.locale.id, "en");
    return "queued-1";
  };
  const { ctx } = context(() => assert.fail("must not fetch"));
  assert.deepEqual(await slack({ transport }).send(message, ctx), {
    providerMessageId: "queued-1",
  });
  assert.equal(seen[0]?.text, "Headline\nSummary");
});

test("an injected transport's AppError stands, and anything else is an unknown outcome", async () => {
  const { ctx } = context(() => assert.fail("must not fetch"));
  const failing = (thrown: unknown) =>
    slack({ transport: () => Promise.reject(thrown) }).send(message, ctx);
  await assert.rejects(failing(new AppError("rate_limited", "later")), { code: "rate_limited" });
  await assert.rejects(failing(new TypeError("socket hang up")), { code: "outcome_unknown" });
});

test("a payload that would break a limit is never handed to the transport", async () => {
  const { ctx } = context(() => assert.fail("must not fetch"));
  const output = slack({ transport: () => assert.fail("must not send") });
  await assert.rejects(output.send({ ...message, detailUrl: "mailto:x@y" }, ctx), {
    code: "invalid_data",
  });
});

test("the container is one switch: off, the same message goes out without the frame", async () => {
  const seen: SlackPayload[] = [];
  const transport: SlackTransport = async (payload) => {
    seen.push(payload);
    return null;
  };
  const { ctx } = context(() => assert.fail("must not fetch"));
  await slack({ transport }).send(message, ctx);
  await slack({ transport, container: false }).send(message, ctx);
  const [framed, flat] = seen;
  assert.deepEqual(
    framed?.blocks.map((block) => block.type),
    ["container"],
  );
  assert.deepEqual(
    flat?.blocks.map((block) => block.type),
    ["header", "context", "rich_text", "divider", "actions"],
  );
});
