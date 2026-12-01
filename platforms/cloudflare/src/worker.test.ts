import assert from "node:assert/strict";
import { test } from "node:test";

import type { Deployment, Source } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH, scriptedLlm, testLocale } from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import type { LogLevel } from "@tracker/kernel";
import { z } from "zod";

import { fakeD1, fakeQueue, fakeR2 } from "./fake-bindings.ts";
import type { FakeD1, FakeQueue } from "./fake-bindings.ts";
import { cloudflare, queueStage } from "./worker.ts";
import type { MessageBatch, SiteParts, WorkerOptions } from "./worker.ts";

const SECRET = "https://discord.com/api/webhooks/1/hook-token-value";

interface Env {
  readonly DB: FakeD1;
  readonly BLOBS: ReturnType<typeof fakeR2>;
  readonly POLL_QUEUE: FakeQueue;
  readonly READ_QUEUE: FakeQueue;
  readonly DELIVER_QUEUE: FakeQueue;
  readonly PAUSE_AI?: string;
  readonly DISCORD_NEWS: string;
}

function env(overrides: Partial<Env> = {}): Env {
  return {
    DB: fakeD1(),
    BLOBS: fakeR2(),
    POLL_QUEUE: fakeQueue(),
    READ_QUEUE: fakeQueue(),
    DELIVER_QUEUE: fakeQueue(),
    DISCORD_NEWS: SECRET,
    ...overrides,
  };
}

// A source whose poll logs a secret, so the test can see the redaction, notes that it ran in its
// state, and proposes nothing.
const quiet: Source<{ readonly n: number }, { readonly ok: boolean }> = {
  id: "alpha",
  pollEveryMinutes: 5,
  facts: z.object({ n: z.number() }),
  judgment: z.object({ ok: z.boolean() }),
  rule: { id: "alpha.rule", version: "1" },
  title: { en: "Alpha", ja: "Alpha", "zh-CN": "Alpha" },
  async poll(ctx) {
    ctx.log.info("alpha.polled", { note: `posting to ${await ctx.secrets.get("DISCORD_NEWS")}` });
    await ctx.state.put("meta", "polled", ctx.now());
  },
  read: () => Promise.reject(new AppError("internal", "not read here")),
  decide: () => ({ outcome: "timeline", reasons: [] }),
};

const deployment: Deployment = {
  locale: testLocale("zh-CN"),
  siteOrigin: "https://news.example.com",
  timeZone: "Asia/Tokyo",
  llm: () => scriptedLlm(),
  sources: [quiet],
  outputs: {},
  routes: [],
};

function worker(overrides: Partial<WorkerOptions> = {}) {
  const lines: { level: LogLevel; line: string }[] = [];
  const sites: SiteParts[] = [];
  const handlers = cloudflare<Env>(deployment, {
    site: (parts) => {
      sites.push(parts);
      return async (request) => new Response(`site ${new URL(request.url).pathname}`);
    },
    platform: { clock: manualClock(TEST_EPOCH) },
    write: (level, line) => lines.push({ level, line }),
    ...overrides,
  });
  const events = () => lines.map(({ line }) => String(JSON.parse(line).event));
  return { handlers, lines, sites, events };
}

interface Settled {
  readonly acked: string[];
  readonly retried: string[];
}

function batch(queue: string, bodies: Record<string, unknown>): MessageBatch & Settled {
  const acked: string[] = [];
  const retried: string[] = [];
  return {
    queue,
    acked,
    retried,
    messages: Object.entries(bodies).map(([id, body]) => ({
      id,
      body,
      ack: () => acked.push(id),
      retry: () => retried.push(id),
    })),
  };
}

const migrations = (db: FakeD1): number =>
  db.statements.filter((sql) => sql.startsWith("SELECT id FROM tracker_migrations")).length;

const controller = { cron: "* * * * *", scheduledTime: TEST_EPOCH };

test("scheduled migrates once per isolate, then ticks", async () => {
  const { handlers, events } = worker();
  const bindings = env();
  await handlers.scheduled(controller, bindings);
  assert.deepEqual(bindings.POLL_QUEUE.sent, [{ kind: "poll", source: "alpha" }]);
  assert.ok(events().includes("worker.ready"));

  await handlers.scheduled(controller, bindings);
  assert.equal(migrations(bindings.DB), 1);
});

test("fetch hands the site the deployment's sources and each source's own state to read", async () => {
  const { handlers, sites } = worker();
  const bindings = env();
  await handlers.scheduled(controller, bindings);
  await handlers.queue(
    batch("tracker-next-poll-dev", { m1: { kind: "poll", source: "alpha" } }),
    bindings,
  );
  await handlers.fetch(new Request("https://news.example.com/"), bindings);
  const [parts] = sites;
  assert.ok(parts !== undefined);
  assert.equal(parts.sources, deployment.sources);
  assert.equal(parts.routes, deployment.routes);
  assert.equal((await parts.state("alpha").get("meta", "polled"))?.value, TEST_EPOCH);
  assert.equal(await parts.state("beta").get("meta", "polled"), null);
  // The platform identifies nobody, and an action runs with the engine's context for its source.
  assert.equal(parts.identify, undefined);
  const action = parts.actions("alpha", null);
  assert.equal(action.identity, null);
  assert.equal(action.siteOrigin, "https://news.example.com");
  assert.equal((await action.state.get("meta", "polled"))?.value, TEST_EPOCH);
  assert.equal(await action.entries.get("missing"), null);
});

test("a failed migration is logged at error level, fails the invocation, and runs again next time", async () => {
  const { handlers, lines, events } = worker();
  const bindings = env();
  bindings.DB.failing = true;
  await assert.rejects(handlers.scheduled(controller, bindings), { code: "upstream_unavailable" });
  assert.ok(lines.some(({ level, line }) => level === "error" && line.includes("migrate_failed")));
  assert.equal(bindings.POLL_QUEUE.sent.length, 0);

  const failed = batch("tracker-next-poll-dev", { m1: { kind: "poll", source: "alpha" } });
  await assert.rejects(handlers.queue(failed, bindings));
  assert.deepEqual([failed.acked, failed.retried], [[], []]);
  const response = await handlers.fetch(new Request("https://news.example.com/"), bindings);
  assert.equal(response.status, 503);

  bindings.DB.failing = false;
  await handlers.scheduled(controller, bindings);
  assert.equal(bindings.POLL_QUEUE.sent.length, 1);
  assert.equal(events().filter((event) => event === "worker.ready").length, 1);
});

test("queue handles each job, acknowledges what settled and what can never succeed", async () => {
  const { handlers, events } = worker();
  const bindings = env();
  // The tick claims the poll slot that the job then runs in.
  await handlers.scheduled(controller, bindings);
  const jobs: Record<string, unknown> = {
    poll: bindings.POLL_QUEUE.sent[0],
    garbage: { nope: true },
    misrouted: { kind: "deliver", route: "alpha:news" },
  };
  const first = batch("tracker-next-poll-dev", jobs);
  await handlers.queue(first, bindings);
  assert.deepEqual(first.acked.toSorted(), ["garbage", "misrouted", "poll"]);
  assert.deepEqual(first.retried, []);
  assert.equal(events().filter((event) => event === "worker.queue.dropped").length, 2);
  assert.ok(events().includes("alpha.polled"));
});

test("queue retries only the jobs whose handling rejected", async () => {
  const { handlers } = worker();
  const bindings = env();
  await handlers.scheduled(controller, bindings);
  bindings.DB.failing = true;
  const failing = batch("tracker-next-poll-dev", {
    m1: { kind: "poll", source: "alpha" },
    m2: "not a job",
  });
  await handlers.queue(failing, bindings);
  assert.deepEqual(failing.retried, ["m1"]);
  assert.deepEqual(failing.acked, ["m2"]);
});

test("a queue whose name names no stage is loud and acknowledges nothing", async () => {
  const { handlers, lines } = worker();
  const bindings = env();
  const lost = batch("tracker-next-jobs", { m1: { kind: "poll", source: "alpha" } });
  await assert.rejects(handlers.queue(lost, bindings), { code: "invalid_config" });
  assert.deepEqual([lost.acked, lost.retried], [[], []]);
  assert.ok(lines.some(({ level, line }) => level === "error" && line.includes("queue.unknown")));
});

test("queueStage reads the one stage in a queue's name", () => {
  assert.equal(queueStage("tracker-next-poll-dev"), "poll");
  assert.equal(queueStage("read"), "read");
  assert.equal(queueStage("x-deliver"), "deliver");
  for (const name of ["polls", "poll-read", "tracker-next", "deliver_dev"]) {
    assert.throws(() => queueStage(name), { code: "invalid_config" });
  }
});

test("fetch serves the site from the deployment and the isolate's store", async () => {
  const { handlers, sites } = worker();
  const bindings = env();
  const response = await handlers.fetch(new Request("https://news.example.com/status"), bindings);
  assert.equal(await response.text(), "site /status");
  await handlers.fetch(new Request("https://news.example.com/"), bindings);
  const [first, second] = sites;
  assert.ok(first !== undefined && second !== undefined);
  assert.equal(first.store, second.store);
  assert.equal(first.siteOrigin, "https://news.example.com");
  assert.equal(first.timeZone, "Asia/Tokyo");
  assert.equal(first.locale, deployment.locale);
  assert.equal(migrations(bindings.DB), 1);
});

test("log lines are JSON with every text binding redacted", async () => {
  const { handlers, lines } = worker();
  const bindings = env();
  await handlers.scheduled(controller, bindings);
  await handlers.queue(
    batch("tracker-next-poll-dev", { m1: { kind: "poll", source: "alpha" } }),
    bindings,
  );
  const polled = lines.map(({ line }) => JSON.parse(line)).find((r) => r.event === "alpha.polled");
  assert.equal(polled?.note, "posting to [redacted]");
  assert.ok(lines.every(({ line }) => !line.includes("hook-token-value")));
});

test("an invalid switch fails the build loudly", async () => {
  const { handlers, lines } = worker();
  await assert.rejects(handlers.scheduled(controller, env({ PAUSE_AI: "maybe" })), {
    code: "invalid_config",
  });
  assert.ok(lines.some(({ level, line }) => level === "error" && line.includes("build_failed")));
});
