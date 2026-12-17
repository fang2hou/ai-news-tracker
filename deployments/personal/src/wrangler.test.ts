import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createEngine } from "@tracker/engine";
import type { Llm } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import { entryRow, recordingLogger } from "@tracker/engine/testing";
import { DEFAULT_TARGET_TIMEOUT_MS } from "@tracker/llm";
import type { RoleTargets } from "@tracker/llm";
import { queueStage } from "@tracker/platform-cloudflare";
import { memoryPlatform } from "@tracker/platform-memory";
import { z } from "zod";

import { DIGEST_MODELS, ENGINE, MODELS, SITE_ORIGIN, composition } from "./composition.ts";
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
    workers_dev: z.boolean(),
    preview_urls: z.boolean(),
    routes: z.array(z.strictObject({ pattern: z.string(), custom_domain: z.literal(true) })),
    assets: z.strictObject({ directory: z.string() }),
    triggers: z.object({ crons: z.array(z.string()) }),
    d1_databases: z.array(
      z.object({ binding: z.string(), database_name: z.string(), database_id: z.string() }),
    ),
    r2_buckets: z.array(z.object({ binding: z.string(), bucket_name: z.string() })),
    queues,
    ai: z.strictObject({ binding: z.literal("AI") }),
    env: z.never().optional(),
  })
  .parse(JSON.parse(jsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"))));

test("one production Worker, with no environments, binds the resources named after it", () => {
  assert.equal(config.name, "ai-news-tracker");
  assert.deepEqual(
    config.d1_databases.map((db) => db.database_name),
    [config.name],
  );
  assert.deepEqual(
    config.r2_buckets.map((bucket) => bucket.bucket_name),
    [`${config.name}-blobs`],
  );
  for (const producer of config.queues.producers) {
    assert.equal(producer.queue, `${config.name}-${queueStage(producer.queue)}`);
  }
  for (const name of [
    ...config.d1_databases.map((db) => db.database_name),
    ...config.r2_buckets.map((bucket) => bucket.bucket_name),
    ...config.queues.producers.map((producer) => producer.queue),
  ]) {
    assert.ok(!name.includes("-next") && !name.endsWith("-dev"), name);
  }
});

test("the Worker binds Workers AI for PDF text extraction", () => {
  assert.deepEqual(config.ai, { binding: "AI" });
});

test("each queue binding produces to and consumes from the queue of its own stage", () => {
  const stages = { POLL_QUEUE: "poll", READ_QUEUE: "read", DELIVER_QUEUE: "deliver" };
  assert.deepEqual(config.queues.producers.map((producer) => producer.binding).toSorted(), [
    "DELIVER_QUEUE",
    "POLL_QUEUE",
    "READ_QUEUE",
  ]);
  for (const producer of config.queues.producers) {
    assert.equal(queueStage(producer.queue), stages[producer.binding as keyof typeof stages]);
  }
  assert.deepEqual(
    config.queues.consumers.map((consumer) => consumer.queue).toSorted(),
    config.queues.producers.map((producer) => producer.queue).toSorted(),
  );
  // Each poll runs in its own invocation with its own budget, and a read waits on a model.
  for (const consumer of config.queues.consumers) {
    if (queueStage(consumer.queue) !== "deliver") assert.equal(consumer.max_batch_size, 1);
  }
});

test("the Worker ticks every minute, binds the stores, and serves the composition's origin on its custom domain", () => {
  assert.deepEqual(config.triggers.crons, ["* * * * *"]);
  assert.deepEqual(
    config.d1_databases.map((db) => db.binding),
    ["DB"],
  );
  assert.deepEqual(
    config.r2_buckets.map((bucket) => bucket.binding),
    ["BLOBS"],
  );
  assert.deepEqual(
    config.routes.map((route) => route.pattern),
    [new URL(SITE_ORIGIN).hostname],
  );
  assert.equal(new URL(SITE_ORIGIN).hostname.split(".")[0], config.name);
  assert.ok(config.compatibility_date <= "2026-12-01");
});

// Preview URLs are served on workers.dev, so they need it on.
test("uploaded versions get Preview URLs on workers.dev", () => {
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, true);
});

test("the real composition, with its real model targets, is a valid deployment", () => {
  const deployment = composition();
  assert.doesNotThrow(() => createEngine(deployment, memoryPlatform(), { log: recordingLogger() }));
  assert.equal(deployment.locale.id, "zh-CN");
  assert.deepEqual(
    deployment.routes.map((route) => [route.from, route.to, route.dryRun]),
    [
      ["changelog", "news", undefined],
      ["hn", "news", undefined],
      ["submissions", "news", undefined],
    ],
  );
});

test("both roles try GLM, then DeepSeek V4.1 Flash with reasoning on, on Command Code", () => {
  const chain = [
    { provider: "commandcode", model: "z-ai/glm-5.3-flash" },
    {
      provider: "commandcode",
      model: "deepseek/deepseek-v4.1-flash",
      body: { reasoning_effort: "high" },
      timeoutMs: 240_000,
    },
  ];
  assert.deepEqual(MODELS.deep, chain);
  assert.deepEqual(MODELS.fast, chain);
  for (const targets of [MODELS.deep, MODELS.fast]) {
    const [glm, deepseek] = targets;
    assert.match(deepseek?.body?.["reasoning_effort"] ?? "", /^(low|high|max)$/u);
    assert.equal(glm?.body, undefined);
  }
});

// The wall time one queue consumer invocation may run on Cloudflare.
const QUEUE_CONSUMER_WALL_MS = 15 * 60_000;
const SETTLE_MS = 60_000;

const chainMs = (targets: RoleTargets["deep"]): number =>
  targets.reduce((sum, target) => sum + (target.timeoutMs ?? DEFAULT_TARGET_TIMEOUT_MS), 0);

test("every target keeps its own time, and two whole chains fit inside the read lease", () => {
  for (const targets of [MODELS.deep, MODELS.fast]) {
    assert.equal(chainMs(targets), 360_000);
    assert.ok(2 * chainMs(targets) + SETTLE_MS <= ENGINE.readLeaseMs);
  }
  assert.ok(ENGINE.readLeaseMs + SETTLE_MS <= QUEUE_CONSUMER_WALL_MS);
  assert.match(
    readFileSync(new URL("worker.ts", import.meta.url), "utf8"),
    /cloudflare<Env>\(composition\(\), \{\s*site: createSite,\s*engine: ENGINE,\s*\}\)/u,
  );
});

test("a recheck after a first answer that used the whole chain still gets the whole chain", async () => {
  const clock = manualClock(Date.UTC(2026, 11, 16, 13, 48));
  const platform = memoryPlatform({ clock });
  const notes = new TextEncoder().encode("- Type /usage in a chat to see its remaining quota.");
  const ref = await platform.blobs.put(notes);
  const facts = {
    kind: "github",
    repo: "stablyai/orca",
    tag: "v1.4.312",
    version: "1.4.312",
    notesRef: ref,
    notesHash: ref,
    seenAt: clock.now(),
  };
  const entry = entryRow({ source: "changelog", key: "github/stablyai/orca/v1.4.312", facts });
  await platform.store.insertEntry(entry);
  const budgets: number[] = [];
  const llm: Llm = {
    object(request) {
      budgets.push(request.timeoutMs ?? Infinity);
      const answer =
        budgets.length === 1
          ? { summary: "Nothing.", points: [], impact: 0 }
          : {
              summary: "Type `/usage` in a chat to see its remaining quota.",
              points: [
                { category: "new", text: "Type `/usage` to see the quota.", implication: null },
              ],
              impact: 2,
            };
      // The first answer arrives as late as the whole chain allows.
      if (budgets.length === 1) clock.advance(chainMs(MODELS.deep));
      return Promise.resolve({
        value: request.schema.parse(answer),
        model: "test/chain",
        usage: null,
      });
    },
  };
  const engine = createEngine(
    composition(() => llm),
    platform,
    {
      ...ENGINE,
      log: recordingLogger(),
    },
  );
  await engine.handle({ kind: "read", entry: entry.id });
  assert.equal(budgets.length, 2);
  assert.ok((budgets[1] ?? 0) >= chainMs(MODELS.deep));
  assert.equal((await platform.store.getEntry(entry.id))?.status, "listed");
});

test("the digests try the same chain, each target with twice its time, and fit inside the digest lease", () => {
  for (const targets of [DIGEST_MODELS.deep, DIGEST_MODELS.fast]) {
    assert.deepEqual(
      targets.map((target) => ({ ...target, timeoutMs: 0 })),
      MODELS.deep.map((target) => ({ ...target, timeoutMs: 0 })),
    );
    assert.deepEqual(
      targets.map((target) => target.timeoutMs),
      MODELS.deep.map((target) => 2 * (target.timeoutMs ?? DEFAULT_TARGET_TIMEOUT_MS)),
    );
    const total = targets.reduce((sum, target) => sum + (target.timeoutMs ?? 0), 0);
    assert.ok(total < DEFAULT_TIMING.issueLeaseMs - 60_000);
  }
});

test("the Worker serves the assembled static assets, built first", () => {
  const raw = z
    .object({ build: z.strictObject({ command: z.string() }) })
    .parse(JSON.parse(jsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"))));
  assert.equal(raw.build.command, "node src/build-assets.ts");
  assert.equal(
    new URL(config.assets.directory.replace(/\/?$/u, "/"), new URL("../", import.meta.url)).href,
    ASSETS_OUT.href,
  );
});
