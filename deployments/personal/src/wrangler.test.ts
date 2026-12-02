import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createEngine } from "@tracker/engine";
import { recordingLogger } from "@tracker/engine/testing";
import { queueStage } from "@tracker/platform-cloudflare";
import { memoryPlatform } from "@tracker/platform-memory";
import { z } from "zod";

import { SITE_ORIGIN, composition } from "./composition.ts";
import { ASSETS_OUT } from "./static.ts";

// The file holds no comments; the formatter writes trailing commas, which JSON does not allow.
function jsonc(text: string): string {
  return text.replaceAll(/,(\s*[\]}])/gu, "$1");
}

const queues = z.object({
  producers: z.array(z.object({ binding: z.string(), queue: z.string() })),
  consumers: z.array(z.object({ queue: z.string(), max_batch_size: z.number() })),
});

const config = z
  .object({
    name: z.string(),
    main: z.literal("src/worker.ts"),
    compatibility_date: z.string(),
    assets: z.strictObject({ directory: z.string() }),
    env: z.object({
      dev: z.object({
        name: z.string(),
        triggers: z.object({ crons: z.array(z.string()) }),
        d1_databases: z.array(
          z.object({ binding: z.string(), database_name: z.string(), database_id: z.string() }),
        ),
        r2_buckets: z.array(z.object({ binding: z.string(), bucket_name: z.string() })),
        queues,
      }),
    }),
  })
  .parse(JSON.parse(jsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"))));

const dev = config.env.dev;

// What the predecessor's Workers, database, bucket and queues are called: none may be reused.
const PREDECESSOR = new Set([
  "ai-news-tracker-pipeline",
  "ai-news-tracker-pipeline-dev",
  "ai-news-tracker-web",
  "ai-news-tracker-web-dev",
  "ai-news-tracker",
  "ai-news-tracker-dev",
  "ai-news-tracker-blobs",
  "ai-news-tracker-blobs-dev",
  "q-poll",
  "q-poll-dev",
  "q-triage",
  "q-triage-dev",
  "q-deep",
  "q-deep-dev",
  "q-deliver",
  "q-deliver-dev",
]);

test("every resource of the dev environment is new and named apart from the predecessor's", () => {
  const names = [
    config.name,
    dev.name,
    ...dev.d1_databases.map((db) => db.database_name),
    ...dev.r2_buckets.map((bucket) => bucket.bucket_name),
    ...dev.queues.producers.map((producer) => producer.queue),
  ];
  for (const name of names) {
    assert.ok(name.includes("-next"), name);
    assert.ok(!PREDECESSOR.has(name), name);
  }
});

test("each queue binding produces to and consumes from the queue of its own stage", () => {
  const stages = { POLL_QUEUE: "poll", READ_QUEUE: "read", DELIVER_QUEUE: "deliver" };
  assert.deepEqual(dev.queues.producers.map((producer) => producer.binding).toSorted(), [
    "DELIVER_QUEUE",
    "POLL_QUEUE",
    "READ_QUEUE",
  ]);
  for (const producer of dev.queues.producers) {
    assert.equal(queueStage(producer.queue), stages[producer.binding as keyof typeof stages]);
  }
  assert.deepEqual(
    dev.queues.consumers.map((consumer) => consumer.queue).toSorted(),
    dev.queues.producers.map((producer) => producer.queue).toSorted(),
  );
  // Each poll runs in its own invocation with its own budget, and a read waits on a model.
  for (const consumer of dev.queues.consumers) {
    if (queueStage(consumer.queue) !== "deliver") assert.equal(consumer.max_batch_size, 1);
  }
});

test("the dev Worker ticks every minute, binds the stores, and serves the composition's origin", () => {
  assert.deepEqual(dev.triggers.crons, ["* * * * *"]);
  assert.deepEqual(
    dev.d1_databases.map((db) => db.binding),
    ["DB"],
  );
  assert.deepEqual(
    dev.r2_buckets.map((bucket) => bucket.binding),
    ["BLOBS"],
  );
  assert.equal(new URL(SITE_ORIGIN).hostname.split(".")[0], dev.name);
  assert.ok(config.compatibility_date <= "2026-12-01");
});

test("the real composition, with its real model targets, is a valid deployment", () => {
  const deployment = composition();
  assert.doesNotThrow(() => createEngine(deployment, memoryPlatform(), { log: recordingLogger() }));
  assert.equal(deployment.locale.id, "zh-CN");
  assert.deepEqual(
    deployment.routes.map((route) => [route.from, route.to, route.dryRun]),
    [
      ["changelog", "news", true],
      ["hn", "news", true],
      ["submissions", "news", true],
    ],
  );
});

test("the Worker serves the assembled static assets, built first, in every environment", () => {
  const raw = z
    .object({
      build: z.strictObject({ command: z.string() }),
      env: z.record(z.string(), z.object({})),
    })
    .parse(JSON.parse(jsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"))));
  assert.equal(raw.build.command, "node src/build-assets.ts");
  assert.equal(
    new URL(config.assets.directory.replace(/\/?$/u, "/"), new URL("../", import.meta.url)).href,
    ASSETS_OUT.href,
  );
  for (const env of Object.values(raw.env)) {
    assert.ok(!("assets" in env) && !("build" in env));
  }
});
