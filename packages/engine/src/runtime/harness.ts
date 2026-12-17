import { AsyncLocalStorage } from "node:async_hooks";

import { AppError } from "@tracker/kernel";
import { z } from "zod";

import { entryId } from "../ids.ts";
import {
  manualClock,
  memoryBlobs,
  memoryQueue,
  memorySecrets,
  memorySourceState,
  memoryStore,
} from "../memory/index.ts";
import type { ManualClock, MemoryQueue } from "../memory/index.ts";
import type { IssueMessage } from "../digest.ts";
import type { Deployment, Output, OutputMessage, Route } from "../output.ts";
import type { Platform } from "../platform.ts";
import type { Entry, EntrySeed, Job, Tier } from "../records.ts";
import type { PollContext, ReadOutcome, Source } from "../source.ts";
import type { EngineStore } from "../store.ts";
import { fakeFetch } from "../testing/fetch.ts";
import { scriptedLlm } from "../testing/llm.ts";
import type { ScriptedLlm } from "../testing/llm.ts";
import { testLocale } from "../testing/locale.ts";
import { recordingLogger } from "../testing/logger.ts";
import type { RecordingLogger } from "../testing/logger.ts";
import { TEST_EPOCH, fakeHash } from "../testing/rows.ts";
import { createEngine } from "./engine.ts";
import type { Engine } from "./engine.ts";
import type { EngineOptions } from "./options.ts";

// Test support for the runtime: the memory platform's parts, scripted sources and outputs, and a
// driver that plays the scheduler and the queue consumer.

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

const watching = new AsyncLocalStorage<() => void>();

/**
 * Runs a job the way a queue consumer would, except that a worker that dies mid-job is noticed:
 * when a fake calls `hang`, the job never settles and this stops waiting for it.
 */
function watch(body: () => Promise<void>): Promise<"done" | "hung"> {
  return new Promise((resolve, reject) => {
    watching.run(
      () => resolve("hung"),
      () => {
        body().then(() => resolve("done"), reject);
      },
    );
  });
}

// A fake's way to die mid-call: it never settles.
export function hang(): Promise<never> {
  watching.getStore()?.();
  return new Promise<never>(() => undefined);
}

export interface TestPlatform extends Platform {
  readonly store: EngineStore;
  readonly queue: MemoryQueue;
  readonly clock: ManualClock;
  readonly paused: { ai: boolean; notifications: boolean };
}

export function testPlatform(clock: ManualClock = manualClock(TEST_EPOCH)): TestPlatform {
  return {
    store: memoryStore(),
    state: memorySourceState(clock),
    blobs: memoryBlobs(),
    queue: memoryQueue(clock),
    secrets: memorySecrets(),
    fetch: fakeFetch(),
    clock,
    paused: { ai: false, notifications: false },
  };
}

export const factsSchema = z.object({ n: z.number().int() });
export type Facts = z.infer<typeof factsSchema>;

export const judgmentSchema = z.object({
  verdict: z.enum(["discard", "timeline", "notify"]),
  tier: z.literal([1, 2, 3]).nullable(),
});
export type Judgment = z.infer<typeof judgmentSchema>;

export const timeline: Judgment = { verdict: "timeline", tier: null };
export const discard: Judgment = { verdict: "discard", tier: null };
export function notify(tier: Tier): Judgment {
  return { verdict: "notify", tier };
}

// What one read of an entry does: judge it, find nothing, fail, die, or ask the model.
export type Answer = Judgment | "nothing" | "hang" | "llm" | AppError;

export interface Revise {
  readonly key: string;
  readonly change: { readonly facts?: Facts; readonly title?: string; readonly reason: string };
}

export interface TestSource extends Source<Facts, Judgment> {
  // Proposed on every poll, so a known key proposes nothing new.
  readonly feed: EntrySeed<Facts>[];
  // Applied on the next poll, then forgotten; `revised` gets each result.
  readonly revisions: Revise[];
  readonly revised: boolean[];
  pollError: AppError | null;
  polls: number;
  // Every read, in order: the key, the revision and the time.
  readonly reads: { readonly key: string; readonly revision: number; readonly at: number }[];
  // What the next reads of `key` answer; the last one repeats. Unscripted keys answer `timeline`.
  answer(key: string, ...answers: Answer[]): TestSource;
  // Adds a seed to the feed.
  publish(key: string, extra?: Partial<EntrySeed<Facts>>): TestSource;
}

export function seed(key: string, extra: Partial<EntrySeed<Facts>> = {}): EntrySeed<Facts> {
  return {
    key,
    url: `https://upstream.example.com/${key}`,
    title: `Title ${key}`,
    publishedAt: TEST_EPOCH - HOUR,
    tags: [],
    facts: { n: 1 },
    origin: { name: "Upstream", icon: null },
    figure: null,
    ...extra,
  };
}

function testDocument(entry: Entry<Facts>) {
  return {
    headline: `${entry.title} (r${entry.revision})`,
    summary: `Summary of ${entry.key} at revision ${entry.revision}.`,
    blocks: [],
    links: { source: entry.url },
  };
}

export function testSource(
  id: string,
  options: { readonly pollEveryMinutes?: number | null } = {},
): TestSource {
  const scripts = new Map<string, Answer[]>();

  const nextAnswer = (key: string): Answer => {
    const queue = scripts.get(key);
    if (queue === undefined || queue.length === 0) return timeline;
    return queue.length > 1 ? (queue.shift() ?? timeline) : (queue[0] ?? timeline);
  };

  const source: TestSource = {
    id,
    pollEveryMinutes: options.pollEveryMinutes === undefined ? 5 : options.pollEveryMinutes,
    facts: factsSchema,
    judgment: judgmentSchema,
    rule: { id: `${id}.rule`, version: "r1" },
    title: { en: id, ja: id, "zh-CN": id },
    feed: [],
    revisions: [],
    revised: [],
    pollError: null,
    polls: 0,
    reads: [],

    async poll(ctx: PollContext<Facts>) {
      source.polls += 1;
      if (source.pollError !== null) throw source.pollError;
      for (const item of source.feed) await ctx.entries.propose(item);
      for (const { key, change } of source.revisions.splice(0)) {
        source.revised.push(await ctx.entries.revise(key, change));
      }
    },

    async read(ctx, entry): Promise<ReadOutcome<Judgment>> {
      source.reads.push({ key: entry.key, revision: entry.revision, at: ctx.now() });
      ctx.log.info("test.read", { key: entry.key });
      const answer = nextAnswer(entry.key);
      const hashes = {
        inputHash: fakeHash(`input:${entry.id}:${entry.revision}:${entry.facts.n}`),
        promptHash: fakeHash(`prompt:${id}`),
      };
      if (answer === "hang") return hang();
      if (answer instanceof AppError) throw answer;
      if (answer === "nothing") {
        return {
          kind: "nothing",
          reason: `Nothing in ${entry.key}`,
          model: "test",
          usage: null,
          ...hashes,
        };
      }
      const judged =
        answer === "llm"
          ? await ctx.llm.object({
              role: "fast",
              system: "Judge the entry.",
              prompt: entry.title,
              schema: judgmentSchema,
            })
          : { value: answer, model: "test", usage: null };
      return {
        kind: "document",
        document: testDocument(entry),
        judgment: judged.value,
        // The evidence is the entry's title, which `original` reads back as its text.
        evidenceRef: await ctx.blobs.put(new TextEncoder().encode(entry.title)),
        model: judged.model,
        usage: judged.usage,
        ...hashes,
      };
    },

    original(evidence) {
      return { title: null, text: new TextDecoder().decode(evidence), discussion: [] };
    },

    decide({ judgment }) {
      if (judgment.verdict === "notify") {
        return { outcome: "notify", tier: judgment.tier ?? 1, reasons: ["test.notify"] };
      }
      return { outcome: judgment.verdict, reasons: [`test.${judgment.verdict}`] };
    },

    answer(key, ...answers) {
      scripts.set(key, answers);
      return source;
    },

    publish(key, extra = {}) {
      source.feed.push(seed(key, extra));
      return source;
    },
  };
  return source;
}

export interface Received {
  readonly entry: string;
  readonly title: string;
  readonly tier: Tier;
  readonly detailUrl: string;
  readonly at: number;
}

export interface Notice {
  readonly severity: "problem" | "recovered";
  readonly title: string;
  readonly body: string;
  readonly at: number;
}

export interface TestOutput extends Output {
  // Sends that may have reached the channel: the successful, the ambiguous and the hung.
  readonly received: Received[];
  // The message of every call, as the output was handed it.
  readonly messages: OutputMessage[];
  // Every call, whatever happened to it.
  readonly calls: Received[];
  readonly notices: Notice[];
  // Every issue handed to `digest`, whatever happened to its send.
  readonly issues: IssueMessage[];
  // The next sends fail with these, in order; then `always`, when set, applies.
  failNext(...failures: (AppError | "hang")[]): TestOutput;
  always: AppError | "hang" | null;
}

export function testOutput(id = "test"): TestOutput {
  const next: (AppError | "hang")[] = [];
  let sequence = 0;
  const output: TestOutput = {
    id,
    received: [],
    messages: [],
    calls: [],
    notices: [],
    issues: [],
    always: null,
    async send(message: OutputMessage, ctx) {
      const call: Received = {
        entry: message.entry.id,
        title: message.entry.title,
        tier: message.tier,
        detailUrl: message.detailUrl,
        at: ctx.now(),
      };
      output.calls.push(call);
      output.messages.push(message);
      const failure = next.shift() ?? output.always;
      if (failure === "hang") {
        output.received.push(call);
        return hang();
      }
      if (failure !== null) {
        if (failure.kind === "ambiguous") output.received.push(call);
        throw failure;
      }
      output.received.push(call);
      sequence += 1;
      return { providerMessageId: `${id}-${sequence}` };
    },
    async digest(message) {
      output.issues.push(message);
      const failure = next.shift() ?? output.always;
      if (failure === "hang") return hang();
      if (failure !== null) throw failure;
      sequence += 1;
      return { providerMessageId: `${id}-${sequence}` };
    },
    async notice(notice, ctx) {
      output.notices.push({ ...notice, at: ctx.now() });
    },
    failNext(...failures) {
      next.push(...failures);
      return output;
    },
  };
  return output;
}

export interface Harness {
  readonly platform: TestPlatform;
  readonly engine: Engine;
  readonly clock: ManualClock;
  readonly store: EngineStore;
  readonly queue: MemoryQueue;
  readonly log: RecordingLogger;
  readonly llm: ScriptedLlm;
  readonly deployment: Deployment;
  tick(): Promise<void>;
  // Handles due jobs, and the jobs they enqueue, until none is due. Returns how many it handled.
  drain(): Promise<number>;
  // Lets `minutes` minutes pass, ticking and draining every minute as the platform would.
  minutes(minutes: number): Promise<void>;
  // Takes the due jobs without handling them, as if their messages were lost.
  lose(): readonly Job[];
  handle(job: Job): Promise<"done" | "hung">;
  entry(source: string, key: string): Promise<Entry>;
}

export interface HarnessDeployment {
  readonly sources: Deployment["sources"];
  readonly outputs: Deployment["outputs"];
  readonly routes: readonly Route[];
  readonly digests?: NonNullable<Deployment["digests"]>;
  readonly maintainer?: Output;
  readonly siteOrigin?: string;
}

export function harness(
  given: HarnessDeployment,
  options: EngineOptions & { readonly start?: number } = {},
): Harness {
  const { start = TEST_EPOCH, ...engineOptions } = options;
  const clock = manualClock(start);
  const platform = testPlatform(clock);
  const log = recordingLogger();
  const llm = scriptedLlm();
  const deployment: Deployment = {
    locale: testLocale("en"),
    siteOrigin: "https://news.example.com",
    timeZone: "UTC",
    llm: () => llm,
    ...given,
  };
  const engine = createEngine(deployment, platform, { log, ...engineOptions });

  const handle = (job: Job): Promise<"done" | "hung"> => watch(() => engine.handle(job));
  const drain = async (): Promise<number> => {
    let handled = 0;
    for (let round = 0; round < 1000; round += 1) {
      const jobs = platform.queue.takeDue(clock.now());
      if (jobs.length === 0) return handled;
      for (const job of jobs) await handle(job);
      handled += jobs.length;
    }
    throw new Error("The queue never drained");
  };

  return {
    platform,
    engine,
    clock,
    store: platform.store,
    queue: platform.queue,
    log,
    llm,
    deployment,
    tick: () => engine.tick(),
    drain,
    async minutes(count) {
      for (let minute = 0; minute < count; minute += 1) {
        clock.advance(MINUTE);
        await engine.tick();
        await drain();
      }
    },
    lose: () => platform.queue.takeDue(clock.now()),
    handle,
    async entry(source, key) {
      const found = await platform.store.getEntry(await entryId(source, key));
      if (found === null) throw new Error(`No entry ${source}/${key}`);
      return found;
    },
  };
}
