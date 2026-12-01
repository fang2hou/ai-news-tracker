import assert from "node:assert/strict";
import { test } from "node:test";

import { createEngine, entryId } from "@tracker/engine";
import type { GuardedFetch, Llm, Platform } from "@tracker/engine";
import {
  manualClock,
  memoryBlobs,
  memoryQueue,
  memorySecrets,
  memorySourceState,
  memoryStore,
} from "@tracker/engine/memory";
import { recordingLogger, testLocale } from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { TOP_STORIES_URL, itemUrl } from "./api.ts";
import { hn } from "./index.ts";
import type { DeepAnswer } from "./prompt.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 10, 30, 9, 0, 0);
const ID = 7001;

// The whole path on the engine's own runtime and memory parts: a story qualifies, is read and
// listed, is revised when its discussion grows, and the poll stays healthy while AI is paused.
test("on the engine, a story is proposed, read, listed, revised after its discussion grows, and read again with its prior", async () => {
  const clock = manualClock(START);
  const story = { points: 20, comments: 5 };
  let front = [ID, 2, 3];
  const pageCalls: string[] = [];
  const fetch: GuardedFetch = async (url) => {
    if (url === TOP_STORIES_URL) return Response.json(front);
    if (url === "https://example.com/launch") {
      pageCalls.push(url);
      return new Response("<article><p>A coding agent adds a review mode.</p></article>", {
        headers: { "content-type": "text/html" },
      });
    }
    const id = Number(/\/item\/(\d+)\.json$/u.exec(url)?.[1]);
    const items: Record<number, Json> = {
      [ID]: {
        by: "someone",
        descendants: story.comments,
        id: ID,
        kids: [8001],
        score: story.points,
        time: Math.floor((START - HOUR) / 1000),
        title: "A coding agent adds a review mode",
        type: "story",
        url: "https://example.com/launch",
      },
      2: {
        by: "a",
        descendants: 0,
        id: 2,
        score: 3,
        time: 1_796_000_000,
        title: "Two",
        type: "story",
      },
      3: {
        by: "b",
        descendants: 0,
        id: 3,
        score: 2,
        time: 1_796_000_000,
        title: "Three",
        type: "story",
      },
      4: {
        by: "d",
        descendants: 0,
        id: 4,
        score: 1,
        time: 1_796_000_000,
        title: "Four",
        type: "story",
      },
      8001: { by: "c", id: 8001, parent: ID, text: "Useful on day one.", time: 1, type: "comment" },
    };
    if (url === itemUrl(id)) return Response.json(items[id] ?? null);
    throw new AppError("internal", `Unexpected ${url}`);
  };
  const deepPrompts: string[] = [];
  const answer: DeepAnswer = {
    headline: null,
    summary: "A review mode runs the tests before a diff.",
    points: [{ text: "Tests run before every proposed diff.", implication: null }],
    discussion: { summary: "Welcomed.", stances: [] },
    rubric: { fit: 3, impact: 2, substance: 2, evidence: 3 },
  };
  const llm: Llm = {
    async object(request) {
      if (request.role === "deep") {
        deepPrompts.push(request.prompt);
        return { value: request.schema.parse(answer), model: "test/deep", usage: null };
      }
      const { stories } = JSON.parse(request.prompt) as { stories: { id: string }[] };
      const value = {
        stories: stories.map(({ id }) => ({
          id,
          relevance: "core",
          primary_product_release: false,
        })),
      };
      return { value: request.schema.parse(value), model: "test/fast", usage: null };
    },
  };
  const platform: Platform & { paused: { ai: boolean; notifications: boolean } } = {
    store: memoryStore(),
    state: memorySourceState(clock),
    blobs: memoryBlobs(),
    queue: memoryQueue(clock),
    secrets: memorySecrets(),
    fetch,
    clock,
    paused: { ai: false, notifications: false },
  };
  const queue = platform.queue as ReturnType<typeof memoryQueue>;
  const log = recordingLogger();
  const engine = createEngine(
    {
      locale: testLocale("en"),
      siteOrigin: "https://news.example.com",
      timeZone: "UTC",
      llm: () => llm,
      sources: [hn({ top: 3, trackLimit: 3, productReleases: false })],
      outputs: {},
      routes: [],
    },
    platform,
    { log },
  );
  const run = async (at: number) => {
    clock.set(at);
    await engine.tick();
    for (let round = 0; round < 20; round++) {
      const jobs = queue.takeDue(clock.now());
      if (jobs.length === 0) break;
      for (const job of jobs) await engine.handle(job);
    }
  };

  for (let poll = 0; poll < 6; poll++) {
    story.points = 20 + poll * 70;
    story.comments = 5 + poll * 25;
    await run(START + poll * 5 * MINUTE);
  }
  const id = await entryId("hn", String(ID));
  const listed = await platform.store.getEntry(id);
  assert.equal(listed?.status, "listed");
  assert.equal(listed?.outcome, "notify");
  assert.equal(listed?.revision, 1);
  assert.equal(deepPrompts.length, 1);
  const reading =
    listed?.readingId === null || listed === null
      ? null
      : await platform.store.getReading(listed.readingId);
  assert.equal(reading?.document?.links.discussion, `https://news.ycombinator.com/item?id=${ID}`);
  assert.equal((await platform.store.listVerdicts(id)).at(-1)?.rule.id, "hn.story");

  // Three hours on, the discussion has grown by more than twenty comments: the poll revises the
  // entry, the tick releases its reading, and the reading starts from the prior one.
  story.comments += 40;
  await run(START + 30 * MINUTE + 3 * HOUR);
  await run(START + 31 * MINUTE + 3 * HOUR);
  const revised = await platform.store.getEntry(id);
  assert.equal(revised?.revision, 2);
  assert.equal(revised?.readRevision, 2);
  assert.equal(revised?.status, "listed");
  assert.equal(deepPrompts.length, 2);
  assert.equal(
    (JSON.parse(deepPrompts[1] ?? "{}") as { prior: { summary: string } }).prior.summary,
    answer.summary,
  );
  assert.ok(pageCalls.length >= 2);

  // While AI is paused the title screen is refused for a new story, and the poll still succeeds.
  platform.paused.ai = true;
  front = [ID, 2, 4];
  await run(START + 40 * MINUTE + 3 * HOUR);
  const schedule = await platform.store.getSchedule("hn");
  assert.equal(schedule?.consecutiveFailures, 0);
  assert.equal(schedule?.lastPolledAt, START + 40 * MINUTE + 3 * HOUR);
  assert.ok(
    log.records.some(
      (record) => record.event === "hn.relevance.failed" && record.fields["code"] === "ai_paused",
    ),
  );
});
