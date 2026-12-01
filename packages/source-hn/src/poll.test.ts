import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { entrySchema } from "@tracker/engine";
import type { GuardedFetch, Llm, PollContext, SourceState } from "@tracker/engine";
import { manualClock, memorySourceState } from "@tracker/engine/memory";
import type { ManualClock } from "@tracker/engine/memory";
import { pollContext, recordingEntries, recordingLogger } from "@tracker/engine/testing";
import type { RecordingLogger } from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { TOP_STORIES_URL } from "./api.ts";
import { parseConfig } from "./config.ts";
import type { HnOptions, Relevance } from "./config.ts";
import type { Facts } from "./facts.ts";
import { pollHn } from "./poll.ts";
import {
  BOARD_KEY,
  CURSOR_KEY,
  META,
  PUBLISHED,
  READING,
  TRACK,
  URLS,
  boardSchema,
  readingKey,
  sampleCap,
  storyKey,
  trackRowSchema,
} from "./state.ts";
import type { Board } from "./state.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STEP = 5 * MINUTE;
const START = Date.UTC(2026, 10, 30, 9, 0, 0);

interface Item {
  readonly title?: string;
  readonly url?: string | null;
  readonly points?: number;
  readonly comments?: number;
  readonly publishedAt?: number;
  readonly dead?: boolean;
}

// The item JSON the API returns for a story, in its recorded shape.
function storyJson(id: number, item: Item = {}): Json {
  const url = item.url === undefined ? `https://example.com/story/${id}` : item.url;
  return {
    by: "someone",
    descendants: item.comments ?? 1,
    id,
    kids: [],
    score: item.points ?? 5,
    time: Math.floor((item.publishedAt ?? START - HOUR) / 1000),
    title: item.title ?? `Story ${id}`,
    type: "story",
    ...(url === null ? {} : { url }),
    ...(item.dead === true ? { dead: true } : {}),
  };
}

// Hacker News as the poll sees it: a board, items, failures, and an optional cost per request.
function upstream(clock: ManualClock) {
  const items = new Map<number, Json | AppError>();
  const calls: string[] = [];
  const state = { board: [] as number[], listFails: null as AppError | null, msPerCall: 0 };
  const fetch: GuardedFetch = async (url) => {
    calls.push(url);
    clock.advance(state.msPerCall);
    if (url === TOP_STORIES_URL) {
      if (state.listFails !== null) throw state.listFails;
      return Response.json(state.board);
    }
    const id = Number(/\/item\/(\d+)\.json$/u.exec(url)?.[1]);
    const item = items.get(id);
    if (item instanceof AppError) throw item;
    return Response.json(item ?? null);
  };
  const read = (): number[] =>
    calls.flatMap((url) => {
      const id = /\/item\/(\d+)\.json$/u.exec(url)?.[1];
      return id === undefined ? [] : [Number(id)];
    });
  return {
    state,
    items,
    calls,
    fetch,
    read,
    set(id: number, item: Item = {}) {
      items.set(id, storyJson(id, item));
    },
  };
}

// The title screen: answers every story it is asked about from `labels`, `adjacent` by default.
// A label of `skip` leaves the story out of the answer.
function screen() {
  const labels = new Map<number, Relevance | "skip">();
  const nominated = new Set<number>();
  const requests: {
    readonly ids: number[];
    readonly system: string;
    readonly timeoutMs?: number;
  }[] = [];
  let failure: AppError | null = null;
  const llm: Llm = {
    async object(request) {
      if (request.role !== "fast") throw new AppError("internal", "Only the title screen runs");
      const { stories } = JSON.parse(request.prompt) as { stories: { id: string }[] };
      requests.push({
        ids: stories.map((one) => Number(one.id)),
        system: request.system,
        ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
      });
      if (failure !== null) throw failure;
      const answer = {
        stories: stories.flatMap(({ id }) => {
          const label = labels.get(Number(id)) ?? "adjacent";
          return label === "skip"
            ? []
            : [{ id, relevance: label, primary_product_release: nominated.has(Number(id)) }];
        }),
      };
      return { value: request.schema.parse(answer), model: "test/fast", usage: null };
    },
  };
  return {
    llm,
    labels,
    nominated,
    requests,
    fail(error: AppError | null) {
      failure = error;
    },
  };
}

function harness(options: HnOptions = {}) {
  const clock = manualClock(START);
  const config = parseConfig(options);
  const up = upstream(clock);
  const model = screen();
  const memory = memorySourceState(clock)("hn");
  const cost = { msPerWrite: 0 };
  const state: SourceState = {
    get: (partition, key) => memory.get(partition, key),
    list: (partition, range) => memory.list(partition, range),
    delete: (partition, key) => memory.delete(partition, key),
    put(partition, key, value, opts) {
      clock.advance(cost.msPerWrite);
      return memory.put(partition, key, value, opts);
    },
  };
  const recording = recordingEntries<Facts>({ source: "hn", clock });
  // Entries the engine has settled on the site; the recording leaves every entry `queued`.
  const listed = new Set<string>();
  const entries: PollContext<Facts>["entries"] = {
    propose: (seed) => recording.propose(seed),
    revise: (key, change) => recording.revise(key, change),
    async get(key) {
      const entry = await recording.get(key);
      return entry !== null && listed.has(key) ? { ...entry, status: "listed" } : entry;
    },
  };
  let log: RecordingLogger = recordingLogger();
  return {
    clock,
    config,
    up,
    model,
    state,
    cost,
    recording,
    listed,
    get log() {
      return log;
    },
    async poll(when: { readonly at?: number; readonly deadline?: number } = {}) {
      if (when.at !== undefined) clock.set(when.at);
      up.calls.length = 0;
      log = recordingLogger();
      const ctx = pollContext<Facts>({
        source: "hn",
        clock,
        fetch: up.fetch,
        llm: model.llm,
        state,
        entries,
        log,
        ...(when.deadline === undefined ? {} : { deadline: when.deadline }),
      });
      return pollHn(ctx, config);
    },
  };
}

async function keys(state: SourceState, partition: string): Promise<string[]> {
  return (await state.list(partition, { limit: 100_000 })).map((row) => row.key);
}

async function trackRow(state: SourceState, id: number) {
  const stored = await state.get(TRACK, storyKey(id));
  return stored === null ? null : trackRowSchema.parse(stored.value);
}

async function board(state: SourceState): Promise<Board | null> {
  const stored = await state.get(META, BOARD_KEY);
  return stored === null ? null : boardSchema.parse(stored.value);
}

async function cursor(state: SourceState): Promise<string | null> {
  const stored = await state.get(META, CURSOR_KEY);
  return stored === null ? null : ((stored.value as { after: string | null }).after ?? null);
}

// A tracked story written straight into state, as an earlier poll would have left it.
async function tracked(state: SourceState, id: number, publishedAt: number): Promise<void> {
  await state.put(TRACK, storyKey(id), {
    id,
    title: `Story ${id}`,
    url: `https://example.com/story/${id}`,
    publishedAt,
    samples: [],
    verdict: null,
    belowBoard: false,
  });
}

const range = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => from + index);
const sorted = (ids: readonly number[]): number[] => ids.toSorted((a, b) => a - b);

test("a first poll tracks, samples and screens the board, and writes the ranked list", async () => {
  const h = harness();
  h.up.state.board = [11, 12, 13];
  h.up.set(11, { points: 40, comments: 9 });
  h.up.set(12, { points: 30, comments: 2, url: null });
  h.up.set(13, { points: 20, comments: 1 });
  h.model.labels.set(11, "core").set(13, "unrelated");

  const summary = await h.poll();

  assert.deepEqual(summary, { board: 3, proposed: 0, revised: 0, dropped: 0, cutShort: false });
  assert.deepEqual(
    h.model.requests.map((request) => request.ids),
    [[11, 12, 13]],
  );
  const first = await trackRow(h.state, 11);
  assert.deepEqual(first?.samples, [[START, 1, 40, 9]]);
  assert.equal(first?.verdict?.label, "core");
  assert.equal(first?.verdict?.nominated, false);
  assert.equal((await trackRow(h.state, 12))?.url, null);
  const ranked = await board(h.state);
  assert.equal(ranked?.at, START);
  assert.deepEqual(
    ranked?.stories.map((one) => [one.id, one.rank, one.relevance, one.published]),
    [
      [11, 1, "core", false],
      [12, 2, "adjacent", false],
      [13, 3, "unrelated", false],
    ],
  );
  assert.equal(ranked?.stories[1]?.discussionUrl, "https://news.ycombinator.com/item?id=12");
  assert.deepEqual(await keys(h.state, URLS), (await keys(h.state, URLS)).slice(0, 2));
  assert.equal((await keys(h.state, URLS)).length, 2);
  assert.equal(h.recording.proposals.length, 0);
});

test("the rotation gives every tracked story off the board a turn, board first, from where the last poll stopped", async () => {
  const h = harness();
  const front = range(1, 30);
  h.up.state.board = front;
  for (const id of front) h.up.set(id);
  const pool = range(10_000, 200);
  for (const id of pool) {
    h.up.set(id);
    await tracked(h.state, id, START - HOUR);
  }
  const offBoard = () => h.up.read().filter((id) => id >= 10_000);
  const windows: number[][] = [];
  for (let index = 0; index < 8; index++) {
    await h.poll({ at: START + index * STEP });
    windows.push(offBoard());
    assert.ok(front.every((id) => h.up.read().includes(id)));
  }
  assert.deepEqual(windows[0], range(10_000, 30));
  assert.deepEqual(windows[1], range(10_030, 30));
  assert.ok(windows.every((window) => window.length === 30));
  assert.deepEqual(sorted(windows.slice(0, 7).flat()), sorted([...pool, ...range(10_000, 10)]));
  assert.deepEqual(windows[6], [...range(10_180, 20), ...range(10_000, 10)]);
  assert.deepEqual(windows[7], range(10_010, 30));
});

test("a failed list read fails the poll and leaves the rotation where it was", async () => {
  const h = harness();
  h.up.state.board = range(1, 30);
  for (const id of range(1, 30)) h.up.set(id);
  for (const id of range(10_000, 90)) {
    h.up.set(id);
    await tracked(h.state, id, START - HOUR);
  }
  await h.poll();
  const held = await cursor(h.state);
  h.up.state.listFails = new AppError("upstream_unavailable", "down");
  await assert.rejects(h.poll({ at: START + STEP }), (error) => error instanceof AppError);
  assert.equal(await cursor(h.state), held);
  h.up.state.listFails = null;
  h.up.state.board = [900, ...range(1, 29)];
  h.up.set(900);
  await h.poll({ at: START + 2 * STEP });
  assert.deepEqual(
    h.up.read().filter((id) => id >= 10_000),
    range(10_030, 30),
  );
  assert.ok((await trackRow(h.state, 900)) !== null);
});

test("dead, deleted and unreadable stories take their turn once; dead and deleted ones are dropped", async () => {
  const h = harness({ top: 3, trackLimit: 6 });
  h.up.state.board = [1, 2, 3];
  for (const id of [1, 2, 3]) h.up.set(id);
  for (const id of range(100, 9)) {
    h.up.set(id);
    await tracked(h.state, id, START - HOUR);
  }
  h.up.items.set(100, { id: 100, type: "story", dead: true, time: 1, title: "x" });
  h.up.items.set(101, { deleted: true, id: 101, time: 1, type: "story" });
  h.up.items.set(102, new AppError("upstream_unavailable", "flaky"));
  const first = await h.poll();
  assert.deepEqual(sorted(h.up.read().filter((id) => id >= 100)), [100, 101, 102]);
  assert.equal(first.dropped, 2);
  assert.equal(await trackRow(h.state, 100), null);
  assert.equal(await trackRow(h.state, 101), null);
  assert.ok((await trackRow(h.state, 102)) !== null);
  await h.poll({ at: START + STEP });
  assert.deepEqual(sorted(h.up.read().filter((id) => id >= 100)), [103, 104, 105]);
});

test("a story failing to load is skipped, but every story failing fails the poll", async () => {
  const h = harness({ top: 3 });
  h.up.state.board = [1, 2, 3];
  h.up.set(1);
  h.up.set(2);
  h.up.items.set(3, new AppError("timeout", "slow"));
  const summary = await h.poll();
  assert.equal(summary.board, 2);
  for (const id of [1, 2]) h.up.items.set(id, new AppError("upstream_unavailable", "down"));
  await assert.rejects(h.poll({ at: START + STEP }), (error) => error instanceof AppError);
});

test("tracked stories back on the board take their turn without a slot; a small pool is read whole", async () => {
  const h = harness({ top: 3, trackLimit: 6 });
  for (const id of range(100, 5)) {
    h.up.set(id);
    await tracked(h.state, id, START - HOUR);
  }
  h.up.state.board = [100, 101, 1];
  h.up.set(1);
  await h.poll();
  assert.deepEqual(sorted(h.up.read()), [1, 100, 101, 102, 103, 104]);
  const full = harness({ top: 6, trackLimit: 6 });
  full.up.state.board = range(1, 6);
  for (const id of range(1, 6)) full.up.set(id);
  for (const id of range(100, 5)) {
    full.up.set(id);
    await tracked(full.state, id, START - HOUR);
  }
  await full.poll();
  assert.deepEqual(sorted(full.up.read()), range(1, 6));
});

interface SeriesFixture {
  readonly stories: readonly {
    readonly id: number;
    readonly title: string;
    readonly relevance: Relevance | null;
    readonly publishedAt: number;
    readonly samples: readonly ([number, number | null, number, number] | null)[];
  }[];
  readonly polls: readonly {
    readonly at: number;
    readonly stories: Readonly<
      Record<string, { heat: number; level: string | null; gates: readonly string[] }>
    >;
  }[];
}

test("polls over the recorded series propose each story at the poll its gate opens, with the predecessor's score", async () => {
  const series = JSON.parse(
    readFileSync(new URL("../fixtures/series.json", import.meta.url), "utf8"),
  ) as SeriesFixture;
  const h = harness({ relevance: { maxBatch: 50 }, productReleases: false });
  for (const story of series.stories) {
    h.model.labels.set(story.id, story.relevance ?? "skip");
  }
  const sparse = series.stories.find((story) => story.id === 1006);
  assert.ok(sparse !== undefined);
  await tracked(h.state, sparse.id, sparse.publishedAt);
  const proposedAt = new Map<string, number>();
  for (const [index, poll] of series.polls.entries()) {
    const ranked: [number, number][] = [];
    for (const story of series.stories) {
      const sample = story.samples[index];
      if (sample === null || sample === undefined) {
        h.up.items.set(story.id, new AppError("upstream_unavailable", "not sampled this poll"));
        continue;
      }
      const [, rank, points, comments] = sample;
      if (rank !== null) ranked.push([rank, story.id]);
      h.up.set(story.id, { title: story.title, points, comments, publishedAt: story.publishedAt });
    }
    h.up.state.board = ranked.toSorted(([a], [b]) => a - b).map(([, id]) => id);
    const before = h.recording.proposals.length;
    await h.poll({ at: poll.at });
    for (const proposal of h.recording.proposals.slice(before)) {
      proposedAt.set(proposal.key, index);
      const expected = poll.stories[proposal.key];
      assert.ok(expected !== undefined);
      assert.ok(Math.abs(proposal.facts.heat - expected.heat) < 1e-8);
      assert.equal(proposal.facts.level, expected.level);
      assert.deepEqual(proposal.facts.gates, expected.gates);
    }
    const written = await board(h.state);
    assert.ok(written !== null);
    for (const entry of written.stories) {
      const expected = poll.stories[String(entry.id)];
      assert.ok(expected !== undefined, `story ${entry.id} at poll ${index}`);
      assert.ok(
        Math.abs(entry.heat - expected.heat) < 1e-8,
        `heat of ${entry.id} at poll ${index}`,
      );
      assert.equal(entry.level, expected.level, `level of ${entry.id} at poll ${index}`);
    }
  }
  assert.deepEqual(Object.fromEntries(proposedAt), { "1002": 1, "1001": 7, "1003": 12 });
  for (const entry of h.recording.list()) entrySchema.parse(entry);
  const discussion = h.recording.proposals.find((proposal) => proposal.key === "1002");
  assert.deepEqual(discussion?.tags, ["core"]);
  assert.equal(discussion?.url, "https://example.com/story/1002");
  assert.equal(
    discussion?.publishedAt,
    series.stories.find((story) => story.id === 1002)?.publishedAt,
  );
  assert.equal(discussion?.facts.relevance, "core");
  assert.equal(discussion?.facts.productRelease, false);
  assert.deepEqual(sorted((await keys(h.state, PUBLISHED)).map(Number)), [1001, 1002, 1003]);
  assert.equal(await trackRow(h.state, 1001), null);
});

test("a story whose link the engine would refuse is proposed with its discussion page", async () => {
  for (const url of [
    "http://203.0.113.7/x",
    "http://localhost/x",
    "https://foo_bar.example.com/a",
  ]) {
    const h = harness();
    h.up.state.board = [1];
    for (let poll = 0; poll < 3; poll++) {
      h.up.set(1, { url, points: 100 + poll * 60, comments: 10 + poll * 30 });
      await h.poll({ at: START + poll * STEP });
    }
    const [entry] = h.recording.list();
    assert.equal(entry?.url, "https://news.ycombinator.com/item?id=1");
    entrySchema.parse(entry);
  }
});

test("a tracked story that ages out off the board is dropped on its turn; one on the board is kept", async () => {
  const h = harness({ top: 2, trackLimit: 6 });
  h.up.state.board = [1, 2];
  h.up.set(1, { publishedAt: START - 30 * HOUR });
  h.up.set(2);
  h.up.set(100, { publishedAt: START - 25 * HOUR });
  h.up.set(101, { publishedAt: START - 23 * HOUR });
  await tracked(h.state, 100, START - 25 * HOUR);
  await tracked(h.state, 101, START - 23 * HOUR);
  const summary = await h.poll();
  assert.equal(summary.dropped, 1);
  assert.equal(await trackRow(h.state, 100), null);
  assert.ok((await trackRow(h.state, 101)) !== null);
  assert.ok((await trackRow(h.state, 1)) !== null);
});

test("the title screen asks at most a batch a poll, reuses stored verdicts, and asks again when its prompt changes", async () => {
  const h = harness({ relevance: { maxBatch: 3 } });
  h.up.state.board = range(1, 5);
  for (const id of range(1, 5)) h.up.set(id);
  await h.poll();
  await h.poll({ at: START + STEP });
  await h.poll({ at: START + 2 * STEP });
  assert.deepEqual(
    h.model.requests.map((request) => request.ids),
    [
      [1, 2, 3],
      [4, 5],
    ],
  );
  assert.ok((h.model.requests[0]?.timeoutMs ?? 0) <= 60_000);
  const changed = harness({ relevance: { maxBatch: 3 }, profile: { topics: ["databases"] } });
  const stored = await h.state.list(TRACK, { limit: 100 });
  for (const row of stored) await changed.state.put(TRACK, row.key, row.value);
  changed.up.state.board = range(1, 5);
  for (const id of range(1, 5)) changed.up.set(id);
  await changed.poll({ at: START + 3 * STEP });
  assert.deepEqual(
    changed.model.requests.map((request) => request.ids),
    [[1, 2, 3]],
  );
  assert.notEqual(changed.model.requests[0]?.system, h.model.requests[0]?.system);
});

test("a failed or paused model call never fails the poll: stories stay unjudged, are tracked, and are asked again", async () => {
  for (const failure of [
    new AppError("ai_paused", "The AI is paused"),
    new AppError("upstream_unavailable", "provider down"),
    new AppError("internal", "No scripted answer is left for the fast role"),
  ]) {
    const h = harness();
    h.up.state.board = [1, 2];
    h.up.set(1);
    h.up.set(2);
    h.model.fail(failure);
    const summary = await h.poll();
    assert.equal(summary.cutShort, false);
    assert.equal((await trackRow(h.state, 1))?.verdict, null);
    assert.equal((await board(h.state))?.stories.length, 2);
    assert.ok(h.log.records.some((record) => record.event === "hn.relevance.failed"));
    h.model.fail(null);
    await h.poll({ at: START + STEP });
    assert.equal(h.model.requests.at(-1)?.ids.length, 2);
    assert.equal((await trackRow(h.state, 1))?.verdict?.label, "adjacent");
  }
});

test("a hot unjudged story cannot qualify while the block is on, and qualifies once judged", async () => {
  const h = harness();
  h.up.state.board = [1];
  h.model.labels.set(1, "skip");
  const hot = (poll: number) => ({
    points: 100 + poll * 60,
    comments: 10 + poll * 30,
    publishedAt: START - HOUR,
  });
  for (let poll = 0; poll < 4; poll++) {
    h.up.set(1, hot(poll));
    await h.poll({ at: START + poll * STEP });
  }
  assert.equal(h.recording.proposals.length, 0);
  h.model.labels.set(1, "adjacent");
  h.up.set(1, hot(4));
  await h.poll({ at: START + 4 * STEP });
  assert.equal(h.recording.proposals.length, 1);
  const open = harness({ relevance: { blockUnrelated: false } });
  open.up.state.board = [1];
  open.model.labels.set(1, "skip");
  for (let poll = 0; poll < 4; poll++) {
    open.up.set(1, hot(poll));
    await open.poll({ at: START + poll * STEP });
  }
  assert.equal(open.recording.proposals[0]?.facts.relevance, null);
});

// The predecessor's editorial check of the product-release scan, with its own board and clock.
test("the scan below the board finds a first-party release, screens it in a kept slot, and qualifies it alone", async () => {
  const start = Date.UTC(2026, 10, 30, 9, 55);
  const h = harness();
  h.clock.set(start);
  const launch = 9100;
  const launchUrl = "https://vendor.example/news/ai-workspace-launch";
  const special = new Map<number, Item>([
    [
      launch,
      { title: "Vendor launches an AI workspace with docs, sheets and slides", url: launchUrl },
    ],
    [
      9001,
      { title: "My workspace changes the default button color", url: "https://example.test/minor" },
    ],
    [
      9002,
      { title: "Our AI platform reinvents everything", url: "https://example.test/marketing" },
    ],
    [9003, { title: "Official AI workspace launch last week", url: "https://example.test/old" }],
    [9004, { title: "Vendor AI workspace office apps", url: `${launchUrl}?utm_source=hn` }],
  ]);
  h.up.state.board = [...range(1, 145), 9001, 9002, 9003, launch, 9004, 9005];
  const serve = () => {
    for (const id of h.up.state.board) {
      const item = special.get(id);
      h.up.set(
        id,
        item === undefined
          ? { points: 0, comments: 0, url: null, publishedAt: start - HOUR }
          : {
              ...item,
              points: 52,
              comments: 28,
              publishedAt: start - (id === 9003 ? 25 : 1) * HOUR,
            },
      );
    }
  };
  h.model.labels.set(launch, "core");
  h.model.nominated.add(launch);
  serve();
  await h.poll({ at: start });
  assert.equal(h.up.read().length, 40);
  assert.ok(h.up.read().includes(launch));
  assert.ok(!h.up.read().includes(9005));
  assert.equal((await board(h.state))?.stories.length, 30);
  assert.equal(h.model.requests[0]?.ids.length, 10);
  assert.ok(h.model.requests[0]?.ids.includes(9001));
  await h.poll({ at: start + STEP });
  await h.poll({ at: start + 2 * STEP });
  const [proposal] = h.recording.proposals;
  assert.equal(proposal?.key, String(launch));
  assert.equal(proposal?.facts.productRelease, true);
  assert.deepEqual(proposal?.facts.gates, []);
  assert.deepEqual(proposal?.tags, ["core"]);
  await h.poll({ at: start + HOUR });
  assert.ok((await trackRow(h.state, 9001)) !== null);
  assert.ok((await trackRow(h.state, 9002)) !== null);
  assert.equal(await trackRow(h.state, 9003), null);
  assert.equal(await trackRow(h.state, 9004), null);
  assert.equal(h.recording.proposals.length, 1);
  const off = harness({ productReleases: false });
  off.clock.set(start);
  off.up.state.board = h.up.state.board;
  for (const [id, json] of h.up.items) off.up.items.set(id, json);
  await off.poll({ at: start });
  assert.equal(off.up.read().length, 30);
});

// A published story on the board with a reading behind it, as `read` would have left it.
async function published(h: ReturnType<typeof harness>, id: number, comments: number) {
  h.up.state.board = [id];
  h.model.labels.set(id, "core");
  for (let poll = 0; poll < 3; poll++) {
    h.up.set(id, { points: 120 + poll * 80, comments: 100 + poll * 40, publishedAt: START - HOUR });
    await h.poll({ at: START + poll * STEP });
  }
  assert.equal(h.recording.proposals.length, 1);
  await h.state.put(READING, readingKey(id, 1), {
    revision: 1,
    at: START + 3 * STEP,
    comments,
    commentIds: [],
    summary: "A summary.",
    points: ["A point."],
    discussion: null,
  });
  h.listed.add(String(id));
}

test("a published story is revised once its discussion grew enough since its reading, after the interval", async () => {
  const h = harness();
  await published(h, 7, 200);
  const at = START + 3 * STEP;
  h.up.set(7, { points: 400, comments: 219, publishedAt: START - HOUR });
  assert.equal((await h.poll({ at: at + 4 * HOUR })).revised, 0);
  h.up.set(7, { points: 400, comments: 220, publishedAt: START - HOUR });
  assert.equal((await h.poll({ at: at + 2 * HOUR })).revised, 0);
  const summary = await h.poll({ at: at + 3 * HOUR });
  assert.equal(summary.revised, 1);
  assert.deepEqual(
    h.recording.revisions.map(({ key, change, accepted }) => [key, change.reason, accepted]),
    [["7", "discussion_grew", true]],
  );
  // Queued again for its reading, the entry is not revised a second time.
  h.listed.delete("7");
  assert.equal((await h.poll({ at: at + 3 * HOUR + STEP })).revised, 0);
});

test("a published story is not revised past the refresh age, nor while its entry is not on the site", async () => {
  const h = harness();
  await published(h, 7, 200);
  h.up.set(7, { points: 400, comments: 400, publishedAt: START - HOUR });
  assert.equal((await h.poll({ at: START - HOUR + 24 * HOUR + 1 })).revised, 0);
  assert.equal((await h.poll({ at: START - HOUR + 24 * HOUR })).revised, 1);
  const discarded = harness();
  await published(discarded, 8, 200);
  discarded.listed.delete("8");
  discarded.up.set(8, { points: 400, comments: 400, publishedAt: START - HOUR });
  assert.equal((await discarded.poll({ at: START + 5 * HOUR })).revised, 0);
});

test("a revision refused while the entry is being read is tried again next poll", async () => {
  const h = harness();
  await published(h, 7, 200);
  h.up.set(7, { points: 400, comments: 260, publishedAt: START - HOUR });
  h.recording.setBusy("7");
  assert.equal((await h.poll({ at: START + 5 * HOUR })).revised, 0);
  assert.ok(h.log.records.some((record) => record.event === "hn.revision_deferred"));
  h.recording.setBusy("7", false);
  assert.equal((await h.poll({ at: START + 5 * HOUR + STEP })).revised, 1);
  assert.deepEqual(
    h.recording.revisions.map((one) => one.accepted),
    [false, true],
  );
});

test("a poll cut short by its deadline keeps the board, resumes the rotation after the last finished turn, and the next poll completes it", async () => {
  const h = harness({ top: 3, trackLimit: 9, fetchConcurrency: 1 });
  h.up.state.board = [1, 2, 3];
  for (const id of [1, 2, 3]) h.up.set(id);
  for (const id of range(100, 12)) {
    h.up.set(id);
    await tracked(h.state, id, START - HOUR);
  }
  await h.poll();
  const first = await board(h.state);
  assert.deepEqual(h.up.read(), [1, 2, 3, ...range(100, 6)]);
  assert.equal(await cursor(h.state), storyKey(105));

  // Each request costs a second and the deadline falls during the reads: nothing is written.
  h.up.state.msPerCall = 1000;
  let at = START + STEP;
  const duringReads = await h.poll({ at, deadline: at + 6000 });
  assert.equal(duringReads.cutShort, true);
  assert.deepEqual(h.up.read(), [1, 2, 3, 106, 107]);
  assert.deepEqual(await board(h.state), first);
  assert.equal(await cursor(h.state), storyKey(105));
  assert.equal((await trackRow(h.state, 106))?.samples.length, 0);

  // Each write costs a second and the deadline falls among the writes: the stories written so far
  // keep their samples, and the rotation resumes after the last of them.
  h.up.state.msPerCall = 0;
  h.cost.msPerWrite = 1000;
  at += STEP;
  const duringWrites = await h.poll({ at, deadline: at + 4500 });
  assert.equal(duringWrites.cutShort, true);
  assert.deepEqual(await board(h.state), first);
  assert.equal(await cursor(h.state), storyKey(107));
  for (const id of [106, 107]) assert.equal((await trackRow(h.state, id))?.samples.length, 1);
  for (const id of [108, 109, 110, 111]) {
    assert.equal((await trackRow(h.state, id))?.samples.length, 0);
  }

  h.cost.msPerWrite = 0;
  at += STEP;
  const next = await h.poll({ at });
  assert.equal(next.cutShort, false);
  assert.deepEqual(
    h.up.read().filter((id) => id >= 100),
    [108, 109, 110, 111, 100, 101],
  );
  assert.equal(await cursor(h.state), storyKey(101));
  assert.equal((await board(h.state))?.at, at);
});

test("the state stays bounded over many polls with a churning board", async () => {
  const h = harness();
  const hours = 40;
  let next = 1;
  let live: number[] = [];
  const born = new Map<number, number>();
  for (let poll = 0; poll < hours * 12; poll++) {
    const at = START + poll * STEP;
    // Two stories enter the board each poll and push two off the bottom; they stay readable.
    for (let fresh = 0; fresh < 2; fresh++) {
      born.set(next, at);
      live = [next, ...live];
      next += 1;
    }
    live = live.slice(0, 40);
    h.up.state.board = live.slice(0, 30);
    for (const id of live) {
      const publishedAt = born.get(id) ?? at;
      const age = (at - publishedAt) / HOUR;
      h.up.set(id, { points: Math.round(5 + age * 8), comments: Math.round(age * 3), publishedAt });
    }
    await h.poll({ at });
  }
  const now = START + (hours * 12 - 1) * STEP;
  const rows = (await h.state.list(TRACK, { limit: 100_000 })).map((stored) =>
    trackRowSchema.parse(stored.value),
  );
  // A day of stories, 24 an hour, plus at most two hours of rotation behind.
  assert.ok(rows.length <= 24 * 26, `tracked ${rows.length}`);
  assert.ok(rows.length < next - 1);
  for (const row of rows) {
    assert.ok(now - row.publishedAt <= 26 * HOUR);
    assert.ok(row.samples.length <= sampleCap(h.config));
  }
  // The address index keeps a story for the sample retention after it was posted.
  assert.ok((await keys(h.state, URLS)).length <= 24 * 72);
  assert.deepEqual(await keys(h.state, PUBLISHED), []);
  assert.deepEqual(await keys(h.state, META), [BOARD_KEY, CURSOR_KEY]);
});
