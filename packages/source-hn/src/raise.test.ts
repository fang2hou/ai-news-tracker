import assert from "node:assert/strict";
import { test } from "node:test";

import { createEngine, entryId } from "@tracker/engine";
import type {
  Entry,
  EntryStatus,
  GuardedFetch,
  Llm,
  Outcome,
  Output,
  OutputMessage,
  Platform,
  PollContext,
} from "@tracker/engine";
import {
  manualClock,
  memoryBlobs,
  memoryQueue,
  memorySecrets,
  memorySourceState,
  memoryStore,
} from "@tracker/engine/memory";
import {
  pollContext,
  recordingEntries,
  recordingLogger,
  testLocale,
} from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { TOP_STORIES_URL, itemUrl } from "./api.ts";
import { parseConfig } from "./config.ts";
import { decideStory } from "./decide.ts";
import type { Facts } from "./facts.ts";
import { hn } from "./index.ts";
import type { HnOptions } from "./index.ts";
import type { Judgment } from "./judgment.ts";
import type { DeepAnswer } from "./prompt.ts";
import { raiseEntry, raiseFacts } from "./raise.ts";
import {
  BOARD_KEY,
  META,
  PUBLISHED,
  READING,
  boardSchema,
  publishedRowSchema,
  readingKey,
} from "./state.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 10, 30, 9, 0, 0);
const ID = 7101;

function harness(options: HnOptions) {
  const clock = manualClock(START);
  const story = { points: 300, comments: 10 };
  const fetch: GuardedFetch = async (url) => {
    if (url === TOP_STORIES_URL) return Response.json([ID]);
    if (url === "https://example.com/model") {
      return new Response("<article><p>A lab releases an open-weight model.</p></article>", {
        headers: { "content-type": "text/html" },
      });
    }
    const items: Record<string, Json> = {
      [itemUrl(ID)]: {
        by: "someone",
        descendants: story.comments,
        id: ID,
        kids: [8101],
        score: story.points,
        time: Math.floor((START - HOUR) / 1000),
        title: "A lab releases an open-weight model",
        type: "story",
        url: "https://example.com/model",
      },
      [itemUrl(8101)]: { by: "c", id: 8101, parent: ID, text: "Fast.", time: 1, type: "comment" },
    };
    const item = items[url];
    if (item !== undefined) return Response.json(item);
    throw new AppError("internal", `Unexpected ${url}`);
  };
  const reads: string[] = [];
  // Importance 3: fit and evidence 2, impact and substance 2.
  const answer: DeepAnswer = {
    headline: null,
    summary: "An open-weight model, priced low.",
    points: [{ text: "Output costs 3 dollars per million tokens.", implication: null }],
    discussion: { summary: "Mostly about speed.", stances: [] },
    rubric: { fit: 2, impact: 2, substance: 2, evidence: 2 },
  };
  const llm: Llm = {
    async object(request) {
      if (request.role === "deep") {
        reads.push(request.prompt);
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
  const sent: OutputMessage[] = [];
  const news: Output = {
    id: "test",
    async send(message) {
      sent.push(message);
      return { providerMessageId: String(sent.length) };
    },
  };
  const platform: Platform = {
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
      sources: [hn({ top: 1, bulk: false, productReleases: false, ...options })],
      outputs: { news },
      routes: [{ from: "hn", to: "news", minTier: 1, expiresAfterHours: 6 }],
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
  const entry = async () => platform.store.getEntry(await entryId("hn", String(ID)));
  const level = async () => {
    const stored = await platform.state("hn").get(META, BOARD_KEY);
    return stored === null ? null : (boardSchema.parse(stored.value).stories[0]?.level ?? null);
  };
  return { story, reads, sent, platform, log, run, entry, level };
}

// Sustained on the board with no velocity: G3 qualifies the story with no heat level.
const PUSH = { minImportance: 4, borderlineImportance: 3, borderlineMinHeatLevel: "H2" } as const;
const LEVELS = { h1: 20, h2: 50, h3: 90 };

// The story qualifies cold at its sixth poll and is listed on the timeline: importance 3 is a
// borderline score, and it ran below H2.
async function listedCold(h: ReturnType<typeof harness>): Promise<number> {
  let at = START;
  for (let poll = 0; poll < 8; poll++, at += 5 * MINUTE) await h.run(at);
  const listed = await h.entry();
  assert.equal(listed?.status, "listed");
  assert.equal(listed?.outcome, "timeline");
  assert.equal(h.reads.length, 1);
  assert.equal(h.sent.length, 0);
  return at;
}

test("a story listed on the timeline is raised and sent once when it runs hotter, and never sent again", async () => {
  const h = harness({ push: PUSH, heatLevels: LEVELS });
  let at = await listedCold(h);
  const id = await entryId("hn", String(ID));
  const cold = (await h.platform.store.listVerdicts(id)).at(-1);
  assert.deepEqual(cold?.reasons, ["importance.3", "heat.none", "push.below_floor"]);

  // It starts to climb and reaches H2: the poll revises the entry with the facts it earned, the
  // next tick releases its reading, and the reading carries the borderline score over the bar.
  h.story.points += 10;
  h.story.comments += 5;
  await h.run(at);
  assert.equal((await h.entry())?.status, "queued");
  await h.run(at + MINUTE);
  at += 5 * MINUTE;
  const raised = await h.entry();
  assert.equal(raised?.revision, 2);
  assert.equal(raised?.outcome, "notify");
  assert.equal(raised?.tier, 2);
  assert.equal((raised?.facts as Facts | undefined)?.level, "H2");
  assert.equal(h.reads.length, 2);
  assert.equal(h.sent.length, 1);
  assert.deepEqual((await h.platform.store.listVerdicts(id)).at(-1)?.reasons, [
    "importance.3",
    "heat.h2",
    "push.borderline",
  ]);

  // It climbs on to H3: the entry is raised to tier 3 once, and nothing is sent again.
  for (let poll = 0; poll < 12; poll++, at += 5 * MINUTE) {
    h.story.points += 20 * (poll + 2);
    h.story.comments += 10 * (poll + 2);
    await h.run(at);
  }
  const hottest = await h.entry();
  assert.equal(hottest?.tier, 3);
  assert.equal(hottest?.revision, 3);
  assert.equal(h.reads.length, 3);
  assert.equal(h.sent.length, 1);
  assert.equal(
    (await h.platform.store.listDeliveries(id)).filter((one) => one.state === "sent").length,
    1,
  );
  assert.equal(h.log.records.filter((record) => record.event === "hn.raised").length, 2);
});

test("a story that runs hotter only after the raise window is not judged again", async () => {
  const h = harness({ push: PUSH, heatLevels: LEVELS });
  await listedCold(h);
  // Posted an hour before START: past 24 hours old, it climbs while it is still on the board.
  let at = START + 23 * HOUR + 5 * MINUTE;
  for (let poll = 0; poll < 12; poll++, at += 5 * MINUTE) {
    h.story.points += 20 * (poll + 1);
    h.story.comments += 10 * (poll + 1);
    await h.run(at);
  }
  assert.equal(await h.level(), "H3");
  const entry = await h.entry();
  assert.equal(entry?.revision, 1);
  assert.equal(entry?.outcome, "timeline");
  assert.equal(h.reads.length, 1);
  assert.equal(h.sent.length, 0);
  assert.ok(!h.log.records.some((record) => record.event === "hn.raised"));
});

// A story that qualified through the product-release gate alone, with no heat level.
const PRODUCT_ONLY: Facts = {
  storyId: ID,
  heat: 30,
  level: null,
  relevance: "core",
  gates: [],
  productRelease: true,
  points: 45,
  comments: 12,
  qualifiedAt: START,
};

// Importance 2, below the product-release floor (fit 3).
const BELOW_PRODUCT_FLOOR: Judgment = { fit: 2, impact: 2, substance: 1, evidence: 2 };

const G2 = { heat: 70, level: "H1", gates: ["G2"], points: 400, comments: 180 } as const;

const STORY = {
  id: ID,
  title: "A lab releases an open-weight model",
  url: "https://example.com/model",
  publishedAt: START - HOUR,
  text: null,
  points: G2.points,
  comments: G2.comments,
  kids: [],
  dead: false,
  deleted: false,
};

// A published row and a reading row as they were stored before the poll kept facts and the
// reading kept its rubric.
const OLD_PUBLISHED_ROW = {
  id: ID,
  title: STORY.title,
  url: STORY.url,
  publishedAt: STORY.publishedAt,
  samples: [],
  verdict: { label: "core", nominated: true, prompt: "h" },
  line: [],
  leftAt: null,
  proposedAt: START,
};
const OLD_READING_ROW = {
  revision: 1,
  at: START,
  comments: 12,
  commentIds: [],
  summary: "An open-weight model.",
  points: [],
  discussion: null,
};

interface Setup {
  readonly status?: EntryStatus;
  readonly outcome?: Outcome;
  readonly rubric?: Judgment;
}

async function published(setup: Setup = {}) {
  const clock = manualClock(START + 2 * HOUR);
  const state = memorySourceState(clock)("hn");
  const recording = recordingEntries<Facts>({ source: "hn", clock });
  await recording.propose({
    key: String(ID),
    url: STORY.url,
    title: STORY.title,
    publishedAt: STORY.publishedAt,
    tags: ["core"],
    facts: PRODUCT_ONLY,
    origin: { name: "Hacker News", icon: null },
    figure: null,
  });
  const at = { status: setup.status ?? "listed", outcome: setup.outcome ?? "timeline" };
  const entries: PollContext<Facts>["entries"] = {
    ...recording,
    async get(key) {
      const stored = await recording.get(key);
      return stored === null ? null : ({ ...stored, ...at, tier: null } satisfies Entry<Facts>);
    },
  };
  await state.put(READING, readingKey(ID, 1), {
    ...OLD_READING_ROW,
    ...(setup.rubric === undefined ? {} : { rubric: setup.rubric }),
  });
  await state.put(PUBLISHED, String(ID), OLD_PUBLISHED_ROW);
  const ctx = pollContext<Facts>({ source: "hn", clock, state, entries });
  const row = publishedRowSchema.parse(OLD_PUBLISHED_ROW);
  return { ctx, recording, row, at };
}

const CONFIG = parseConfig({});

test("a published row and a reading row stored before the raise read with no facts and no rubric", () => {
  const row = publishedRowSchema.parse(OLD_PUBLISHED_ROW);
  assert.equal(row.facts, null);
  assert.equal(row.earned, null);
});

test("a product release kept on the timeline is raised when an engagement gate opens, even on rows stored before the raise", async () => {
  const { ctx, recording, row } = await published();
  const raised = await raiseEntry(ctx, CONFIG, STORY, G2, row);
  assert.equal(raised.revised, true);
  assert.equal(recording.revisions.length, 1);
  const facts = recording.revisions[0]?.change.facts;
  assert.equal(recording.revisions[0]?.change.reason, "heat_rose");
  assert.deepEqual(facts?.gates, ["G2"]);
  assert.equal(facts?.productRelease, false);
  assert.equal(facts?.level, "H1");
  assert.equal(facts?.qualifiedAt, PRODUCT_ONLY.qualifiedAt);
  assert.deepEqual(raised.facts, facts);
  assert.deepEqual(raised.earned, facts);
  // The same rubric now clears the bar it was held under.
  const decide = (on: Facts) =>
    decideStory(CONFIG.push, {
      facts: on,
      tags: ["core"],
      publishedAt: STORY.publishedAt,
      judgment: BELOW_PRODUCT_FLOOR,
    });
  assert.equal(decide(PRODUCT_ONLY).outcome, "timeline");
  assert.deepEqual(decide(facts ?? PRODUCT_ONLY), {
    outcome: "notify",
    tier: 1,
    reasons: ["importance.2", "heat.h1", "push.importance"],
  });

  // The facts are now the entry's: the same heat raises nothing again.
  const again = await raiseEntry(ctx, CONFIG, STORY, G2, {
    ...row,
    facts: raised.facts,
    earned: raised.earned,
  });
  assert.equal(again.revised, false);
  assert.equal(recording.revisions.length, 1);
});

test("a rise that cannot move the verdict, by the reading's rubric, reads nothing again", async () => {
  // Importance 1 stays on the timeline whatever the heat.
  const { ctx, recording, row } = await published({
    rubric: { fit: 1, impact: 1, substance: 1, evidence: 1 },
  });
  const raised = await raiseEntry(ctx, CONFIG, STORY, G2, row);
  assert.equal(raised.revised, false);
  assert.equal(recording.revisions.length, 0);
  assert.deepEqual(raised.facts, PRODUCT_ONLY);
  assert.deepEqual(raised.earned?.gates, ["G2"]);
});

test("a rise while the entry is being read waits, and is raised from the earned facts once the entry is at rest", async () => {
  const { ctx, recording, row, at } = await published({
    status: "reading",
    rubric: BELOW_PRODUCT_FLOOR,
  });
  const waiting = await raiseEntry(ctx, CONFIG, STORY, G2, row);
  assert.equal(waiting.revised, false);
  assert.equal(recording.revisions.length, 0);

  // The gate has closed again by the next poll, but the story keeps what it earned.
  at.status = "listed";
  const cooled = { heat: 30, level: null, gates: [], points: 410, comments: 182 } as const;
  const raised = await raiseEntry(ctx, CONFIG, STORY, cooled, {
    ...row,
    facts: waiting.facts,
    earned: waiting.earned,
  });
  assert.equal(raised.revised, true);
  assert.deepEqual(recording.revisions[0]?.change.facts?.gates, ["G2"]);
});

test("facts are raised by new gates and higher levels only, and never lowered", () => {
  assert.equal(raiseFacts(PRODUCT_ONLY, { ...G2, gates: [], level: null }), null);
  const hot = raiseFacts(PRODUCT_ONLY, { ...G2, gates: ["G1", "G2"], level: "H2", heat: 85 });
  assert.deepEqual(hot?.gates, ["G1", "G2"]);
  assert.equal(hot?.level, "H2");
  const cooler = raiseFacts(hot ?? PRODUCT_ONLY, { ...G2, gates: ["G3"], level: "H1", heat: 65 });
  assert.deepEqual(cooler?.gates, ["G1", "G2", "G3"]);
  assert.equal(cooler?.level, "H2");
  assert.equal(cooler?.heat, 85);
});
