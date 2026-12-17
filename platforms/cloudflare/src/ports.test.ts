import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH, blobStoreContract, fakeHash } from "@tracker/engine/testing";

import { bindingSecrets, pausedFrom } from "./bindings.ts";
import { r2Blobs } from "./blobs.ts";
import type { R2Bucket } from "./blobs.ts";
import { cloudflarePlatform } from "./platform.ts";
import { MAX_DELAY_SECONDS, cloudflareQueue, decodeJobs } from "./queue.ts";
import type { Queue } from "./queue.ts";
import type { D1Database, D1PreparedStatement } from "./sql.ts";

function fakeBucket(): R2Bucket & { readonly puts: { key: string; sha256?: string }[] } {
  const objects = new Map<string, Uint8Array>();
  const puts: { key: string; sha256?: string }[] = [];
  return {
    puts,
    async head(key) {
      return objects.has(key) ? { key } : null;
    },
    async get(key) {
      const stored = objects.get(key);
      return stored === undefined ? null : { arrayBuffer: async () => stored.slice().buffer };
    },
    async put(key, value, options) {
      puts.push({ key, ...(options?.sha256 === undefined ? {} : { sha256: options.sha256 }) });
      objects.set(key, new Uint8Array(value.slice(0)));
      return { key };
    },
  };
}

function recordingQueue(): Queue & { readonly sent: { body: unknown; options: unknown }[] } {
  const sent: { body: unknown; options: unknown }[] = [];
  return {
    sent,
    async send(body, options) {
      sent.push({ body, options });
    },
  };
}

blobStoreContract("r2Blobs over a fake bucket", () => r2Blobs(fakeBucket()));

test("r2Blobs writes an object once, with its digest for R2 to check", async () => {
  const bucket = fakeBucket();
  const blobs = r2Blobs(bucket);
  const key = await blobs.put(new TextEncoder().encode("evidence"));
  await blobs.put(new TextEncoder().encode("evidence"));
  assert.deepStrictEqual(bucket.puts, [{ key, sha256: key }]);
  assert.equal(await blobs.get("../not-a-digest"), null);
});

test("the queue sends each job kind to its own queue as JSON, with a capped whole delay", async () => {
  const queues = { poll: recordingQueue(), read: recordingQueue(), deliver: recordingQueue() };
  const queue = cloudflareQueue(queues);
  await queue.send({ kind: "poll", source: "alpha" });
  await queue.send({ kind: "read", entry: fakeHash("e") }, { delaySeconds: 1.2 });
  await queue.send({ kind: "deliver", route: "alpha>news" }, { delaySeconds: 3 * 86_400 });
  await queue.send({ kind: "deliver", route: "alpha>news" }, { delaySeconds: -5 });
  await queue.send({ kind: "digest", digest: "daily", period: "2026-12-17" });
  assert.deepStrictEqual(queues.read.sent[1]?.body, {
    kind: "digest",
    digest: "daily",
    period: "2026-12-17",
  });
  assert.deepStrictEqual(queues.poll.sent, [
    { body: { kind: "poll", source: "alpha" }, options: { contentType: "json", delaySeconds: 0 } },
  ]);
  assert.deepStrictEqual(queues.read.sent[0]?.options, { contentType: "json", delaySeconds: 2 });
  assert.deepStrictEqual(
    queues.deliver.sent.map((sent) => sent.options),
    [
      { contentType: "json", delaySeconds: MAX_DELAY_SECONDS },
      { contentType: "json", delaySeconds: 0 },
    ],
  );
  await assert.rejects(queue.send({ kind: "poll", source: "Not A Slug" }), {
    code: "invalid_data",
  });
  await assert.rejects(
    queue.send({ kind: "poll", source: "alpha" }, { delaySeconds: Number.NaN }),
    {
      code: "invalid_data",
    },
  );
});

const message = (body: unknown) => ({ id: String(Math.random()), body, attempts: 1 });

test("decodeJobs keeps valid jobs of its queue and rejects everything else", () => {
  const good = message({ kind: "read", entry: fakeHash("e") });
  const digest = message({ kind: "digest", digest: "daily", period: "2026-12-17" });
  const bad = [
    message({ kind: "read", entry: "not-a-hash" }),
    message({ kind: "poll", source: "alpha" }),
    message({ kind: "digest", digest: "daily", period: "17 December" }),
    message("read"),
    message(null),
    message({ kind: "unknown" }),
  ];
  const decoded = decodeJobs({ messages: [good, digest, ...bad] }, "read");
  assert.deepStrictEqual(decoded.jobs, [
    { job: { kind: "read", entry: fakeHash("e") }, message: good },
    { job: { kind: "digest", digest: "daily", period: "2026-12-17" }, message: digest },
  ]);
  assert.deepStrictEqual(decodeJobs({ messages: [digest] }, "deliver").jobs, []);
  assert.deepStrictEqual(
    decoded.rejected.map((rejected) => [rejected.message, rejected.error.code]),
    bad.map((rejected) => [rejected, "invalid_data"]),
  );
});

test("secrets come from text bindings and reject with secret_missing otherwise", async () => {
  const secrets = bindingSecrets({ TOKEN: "t", EMPTY: "", DB: {}, FLAG: true });
  assert.equal(await secrets.get("TOKEN"), "t");
  for (const name of ["MISSING", "EMPTY", "DB", "FLAG", "toString", "constructor"]) {
    await assert.rejects(secrets.get(name), { code: "secret_missing" }, name);
  }
});

test("paused comes from Worker variables, unset meaning running", () => {
  assert.deepStrictEqual(pausedFrom({}), { ai: false, notifications: false });
  assert.deepStrictEqual(pausedFrom({ PAUSE_AI: "true", PAUSE_NOTIFICATIONS: "0" }), {
    ai: true,
    notifications: false,
  });
  assert.deepStrictEqual(pausedFrom({ PAUSE_AI: false, PAUSE_NOTIFICATIONS: true }), {
    ai: false,
    notifications: true,
  });
  assert.deepStrictEqual(pausedFrom({ PAUSE_AI: "1", PAUSE_NOTIFICATIONS: "false" }), {
    ai: true,
    notifications: false,
  });
  assert.throws(() => pausedFrom({ PAUSE_AI: "yes" }), { code: "invalid_config" });
});

test("cloudflarePlatform assembles every port from the bindings", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const statement = (sql: string, values: unknown[]): D1PreparedStatement => ({
    bind: (...next) => statement(sql, next),
    first: async () => {
      const row = sqlite.prepare(sql).get(...(values as never[]));
      return row === undefined ? null : { ...row };
    },
    all: async () => ({
      results: sqlite
        .prepare(sql)
        .all(...(values as never[]))
        .map((row) => ({ ...row })),
    }),
    run: async () => ({
      meta: { changes: Number(sqlite.prepare(sql).run(...(values as never[])).changes) },
    }),
  });
  const db: D1Database = {
    prepare: (sql) => statement(sql, []),
    batch: () => Promise.reject(new Error("not used")),
  };
  sqlite.exec(
    "CREATE TABLE schedule (source TEXT PRIMARY KEY, next_poll_at INTEGER NOT NULL, claimed_until INTEGER, last_polled_at INTEGER, consecutive_failures INTEGER NOT NULL) STRICT",
  );
  sqlite.exec(
    "CREATE TABLE source_state (source TEXT, partition TEXT, key TEXT, value TEXT NOT NULL, version INTEGER NOT NULL, expires_at INTEGER, PRIMARY KEY (source, partition, key)) STRICT",
  );
  const queues = { poll: recordingQueue(), read: recordingQueue(), deliver: recordingQueue() };
  const clock = manualClock(TEST_EPOCH);
  // A Worker's env carries its secrets beside the declared bindings.
  const env = {
    DB: db,
    BLOBS: fakeBucket(),
    POLL_QUEUE: queues.poll,
    READ_QUEUE: queues.read,
    DELIVER_QUEUE: queues.deliver,
    PAUSE_NOTIFICATIONS: "true",
    DISCORD_NEWS: "https://discord.example/webhook",
  };
  const platform = cloudflarePlatform(env, {
    clock,
    transport: async () => new Response("from upstream"),
    resolve: async () => ["93.184.215.14"],
  });
  assert.equal(platform.clock, clock);
  assert.equal(platform.pdfText, undefined);
  assert.deepStrictEqual(platform.paused, { ai: false, notifications: true });
  assert.equal(await platform.secrets.get("DISCORD_NEWS"), "https://discord.example/webhook");
  await assert.rejects(platform.secrets.get("DB"), { code: "secret_missing" });
  const withAi = cloudflarePlatform(
    {
      ...env,
      AI: { toMarkdown: async () => ({ format: "text", data: "Converted text" }) },
    },
    { clock },
  );
  assert.equal(
    await withAi.pdfText?.(new Uint8Array([37, 80, 68, 70, 45]), 1000),
    "Converted text",
  );
  await assert.rejects(withAi.secrets.get("AI"), { code: "secret_missing" });
  await platform.queue.send({ kind: "poll", source: "alpha" });
  assert.equal(queues.poll.sent.length, 1);
  const key = await platform.blobs.put(new TextEncoder().encode("b"));
  assert.ok(await platform.blobs.get(key));
  assert.equal(await (await platform.fetch("https://example.com/")).text(), "from upstream");
  await assert.rejects(platform.fetch("http://10.0.0.1/"), { code: "address_blocked" });
  assert.notEqual(
    await platform.store.claimPoll("alpha", { now: TEST_EPOCH, until: TEST_EPOCH + 1 }),
    null,
  );
  await platform.state("alpha").put("p", "k", 1, { expiresAt: TEST_EPOCH + 1 });
  assert.equal((await platform.state("alpha").get("p", "k"))?.value, 1);
  clock.advance(1);
  assert.equal(await platform.state("alpha").get("p", "k"), null);
});
