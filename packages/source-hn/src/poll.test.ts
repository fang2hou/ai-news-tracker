import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Relevance } from "@tracker/editorial";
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
import type { HnOptions } from "./config.ts";
import type { Facts } from "./facts.ts";
import { pollHn } from "./poll.ts";
import {
  BOARD_KEY,
  META,
  PUBLISHED,
  READING,
  TRACK,
  URLS,
  boardSchema,
  publishedRowSchema,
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
const SEARCH = "https://hn.algolia.com/api/v1/";

interface Item {
  readonly title?: string;
  readonly url?: string | null;
  readonly points?: number;
  readonly comments?: number;
  readonly publishedAt?: number;
  readonly dead?: boolean;
  // When the search API last updated the story; the time of the request when absent.
  readonly updatedAt?: number;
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

// A search hit for a story, in the recorded shape of `fixtures/algolia/`.
function hitJson(id: number, item: Item, now: number): Json {
  const url = item.url === undefined ? `https://example.com/story/${id}` : item.url;
  return {
    created_at_i: Math.floor((item.publishedAt ?? START - HOUR) / 1000),
    num_comments: item.comments ?? 1,
    objectID: String(id),
    points: item.points ?? 5,
    title: item.title ?? `Story ${id}`,
    updated_at: new Date(item.updatedAt ?? now).toISOString().replace(/\.\d{3}Z$/u, "Z"),
    url,
  };
}

type Kind = "list" | "front" | "byId" | "scan" | "item";

function kindOf(url: string): Kind {
  if (url === TOP_STORIES_URL) return "list";
  if (url.startsWith(`${SEARCH}search?tags=front_page&`)) return "front";
  if (url.startsWith(`${SEARCH}search?tags=story,(`)) return "byId";
  if (url.startsWith(`${SEARCH}search_by_date?`)) return "scan";
  if (/\/item\/\d+\.json$/u.test(url)) return "item";
  throw new AppError("internal", `Unexpected request ${url}`);
}

function floorsOf(url: string): { points: number; comments: number; since: number } {
  const filters = decodeURIComponent(/numericFilters=([^&]+)/u.exec(url)?.[1] ?? "");
  const value = (name: string) => Number(new RegExp(`${name}>=(\\d+)`, "u").exec(filters)?.[1]);
  return { points: value("points"), comments: value("num_comments"), since: value("created_at_i") };
}

// Hacker News as the poll sees it: a board, items, the search API over the same items, failures,
// and an optional cost per request. A story is in the search API while its official answer is
// the one `set` gave it, so a failing, dead or deleted item is missing there too.
function upstream(clock: ManualClock) {
  const items = new Map<number, Json | AppError>();
  const stories = new Map<number, { json: Json; item: Item }>();
  const calls: string[] = [];
  const state = {
    board: [] as number[],
    // The stories the search API tags as the front page; the board's first 30 when null.
    frontPage: null as number[] | null,
    listFails: null as AppError | null,
    fails: new Map<Kind, AppError | "garbage">(),
    msPerCall: 0,
  };
  const searchable = (id: number): Item | undefined => {
    const known = stories.get(id);
    return known !== undefined && items.get(id) === known.json ? known.item : undefined;
  };
  const hits = (ids: Iterable<number>) =>
    Response.json({
      hits: [...ids].flatMap((id) => {
        const item = searchable(id);
        return item === undefined ? [] : [hitJson(id, item, clock.now())];
      }),
      hitsPerPage: 100,
      page: 0,
    });
  const fetch: GuardedFetch = async (url) => {
    calls.push(url);
    clock.advance(state.msPerCall);
    const kind = kindOf(url);
    const failure = state.fails.get(kind);
    if (failure === "garbage") return new Response("<html>busy</html>");
    if (failure !== undefined) throw failure;
    switch (kind) {
      case "list":
        if (state.listFails !== null) throw state.listFails;
        return Response.json(state.board);
      case "front":
        return hits(state.frontPage ?? state.board.slice(0, 30));
      case "byId":
        return hits([...url.matchAll(/story_(\d+)/gu)].map((match) => Number(match[1])));
      case "scan": {
        const floors = floorsOf(url);
        const found = [...stories.keys()].filter((id) => {
          const item = searchable(id);
          return (
            item !== undefined &&
            (item.points ?? 5) >= floors.points &&
            (item.comments ?? 1) >= floors.comments &&
            Math.floor((item.publishedAt ?? START - HOUR) / 1000) >= floors.since
          );
        });
        const at = (id: number) => searchable(id)?.publishedAt ?? START - HOUR;
        return hits(found.toSorted((a, b) => at(b) - at(a) || b - a).slice(0, 100));
      }
      default: {
        const id = Number(/\/item\/(\d+)\.json$/u.exec(url)?.[1]);
        const item = items.get(id);
        if (item instanceof AppError) throw item;
        return Response.json(item ?? null);
      }
    }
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
    kinds: (): Kind[] => calls.map(kindOf),
    set(id: number, item: Item = {}) {
      const json = storyJson(id, item);
      items.set(id, json);
      stories.set(id, { json, item });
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

function harness(options: HnOptions = {}, fetch?: GuardedFetch) {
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
    pulse: (key, pulse) => recording.pulse(key, pulse),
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
        fetch: fetch ?? up.fetch,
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

async function publishedRow(state: SourceState, id: number) {
  const stored = await state.get(PUBLISHED, storyKey(id));
  return stored === null ? null : publishedRowSchema.parse(stored.value);
}

async function board(state: SourceState): Promise<Board | null> {
  const stored = await state.get(META, BOARD_KEY);
  return stored === null ? null : boardSchema.parse(stored.value);
}

// A tracked story written straight into state, as an earlier poll would have left it.
async function tracked(
  state: SourceState,
  id: number,
  publishedAt: number,
  extra: { readonly heat?: number; readonly belowBoard?: boolean } = {},
): Promise<void> {
  await state.put(TRACK, storyKey(id), {
    id,
    title: `Story ${id}`,
    url: `https://example.com/story/${id}`,
    publishedAt,
    samples: [],
    verdict: null,
    line: extra.heat === undefined ? [] : [[publishedAt, extra.heat, 0]],
    belowBoard: extra.belowBoard ?? false,
  });
}

function polled(log: RecordingLogger): Record<string, unknown> {
  const record = log.records.find((one) => one.event === "hn.polled");
  assert.ok(record !== undefined, "no hn.polled line");
  return record.fields;
}

const recorded = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/algolia/${name}.json`, import.meta.url), "utf8"));

// A recorded search response, as far as these tests read it.
interface Recorded {
  readonly hits: readonly {
    readonly objectID: string;
    readonly created_at_i: number;
    readonly updated_at: string;
  }[];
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
  assert.equal((await keys(h.state, URLS)).length, 2);
  assert.equal(h.recording.proposals.length, 0);
});

test("a normal poll makes four requests: the list, the front page, the followed stories and the scan", async () => {
  const h = harness();
  h.up.state.board = range(1, 200);
  for (const id of h.up.state.board) h.up.set(id, { points: 0, comments: 0 });
  await h.poll();
  assert.deepEqual(h.up.kinds(), ["list", "front", "scan"]);
  // Stories 1 to 5 leave the board and are followed from then on.
  h.up.state.board = range(6, 200);
  await h.poll({ at: START + STEP });
  assert.deepEqual(h.up.kinds(), ["list", "front", "byId", "scan"]);
  assert.deepEqual(
    [...(h.up.calls[2] ?? "").matchAll(/story_(\d+)/gu)].map((match) => Number(match[1])),
    range(1, 5).toReversed(),
  );
  const line = polled(h.log);
  assert.equal(line["bulkHits"], 35);
  assert.equal(line["followed"], 5);
  assert.equal(line["followedRead"], 5);
  assert.equal(line["fallbackRequests"], 0);
  assert.equal(line["oldestBulkAgeSeconds"], 0);
  assert.equal(line["oldestBoardAgeSeconds"], 0);
  // Two lists, an address claim for each of the 5 stories new on the board, a put for each of
  // the 35 stories sampled, and the board: no store read per story.
  assert.equal(line["requests"], 4);
  assert.equal(line["stateOperations"], 2 + 5 + 35 + 1);
  assert.equal(line["entryOperations"], 0);
  const off = harness({ productReleases: false });
  off.up.state.board = range(1, 40);
  for (const id of off.up.state.board) off.up.set(id);
  await off.poll();
  assert.deepEqual(off.up.kinds(), ["list", "front"]);
});

test("on the recorded responses, a poll reads the board, the followed stories and the scan in four requests", async () => {
  const top = recorded("topstories") as number[];
  const front = recorded("front-page") as Recorded;
  const byId = recorded("by-id") as Recorded;
  const scan = recorded("scan") as Recorded;
  const recordedAt = 1_796_125_334_000;
  const missing = top
    .slice(0, 30)
    .find((id) => !front.hits.some((hit) => Number(hit.objectID) === id));
  assert.equal(missing, 50_709_459);
  const fetch: GuardedFetch = async (url) => {
    switch (kindOf(url)) {
      case "list":
        return Response.json(top);
      case "front":
        return Response.json(front);
      case "byId": {
        const asked = new Set([...url.matchAll(/story_(\d+)/gu)].map((match) => match[1]));
        return Response.json({
          ...byId,
          hits: byId.hits.filter((hit) => asked.has(hit.objectID)),
        });
      }
      case "scan":
        return Response.json(scan);
      default:
        throw new AppError("internal", "No story is read from the official API");
    }
  };
  const calls: string[] = [];
  const h = harness({ relevance: { maxBatch: 100 } }, async (url, init) => {
    calls.push(url);
    return fetch(url, init);
  });
  // The 25 stories below the board in the by-id response were on the board before; those posted
  // within a day are followed.
  const followed = byId.hits.filter((hit) => recordedAt - hit.created_at_i * 1000 <= 24 * HOUR);
  for (const hit of byId.hits)
    await tracked(h.state, Number(hit.objectID), hit.created_at_i * 1000);
  await h.poll({ at: recordedAt });

  // The board story missing from the front-page response is in the scan's, so no story is read
  // from the official API.
  assert.deepEqual(calls.map(kindOf), ["list", "front", "byId", "scan"]);
  assert.equal([...(calls[2] ?? "").matchAll(/story_/gu)].length, followed.length);
  const ranked = await board(h.state);
  assert.deepEqual(
    ranked?.stories.map((one) => one.id),
    top.slice(0, 30),
  );
  // A board story is stamped with its search data's time, the fallback with the poll's.
  const first = front.hits.find((hit) => Number(hit.objectID) === top[0]);
  assert.deepEqual(
    (await trackRow(h.state, top[0] ?? 0))?.samples[0]?.[0],
    Date.parse(first?.updated_at ?? ""),
  );
  const late = scan.hits.find((hit) => Number(hit.objectID) === missing);
  assert.deepEqual((await trackRow(h.state, missing))?.samples[0]?.slice(0, 2), [
    Date.parse(late?.updated_at ?? ""),
    29,
  ]);
  for (const hit of followed) {
    const [sample] = (await trackRow(h.state, Number(hit.objectID)))?.samples ?? [];
    assert.equal(sample?.[1], null, `${hit.objectID} is sampled off the board`);
  }
  // The scan's candidates below the board that no one follows are watched as scan-found stories,
  // and each story reaches the title screen once.
  const below = scan.hits
    .map((hit) => Number(hit.objectID))
    .filter(
      (id) =>
        !top.slice(0, 30).includes(id) && !followed.some((hit) => Number(hit.objectID) === id),
    );
  assert.deepEqual(sorted(below), [50_708_563, 50_708_911, 50_711_540]);
  for (const id of below) assert.equal((await trackRow(h.state, id))?.belowBoard, true);
  const screened = h.model.requests.flatMap((request) => request.ids);
  assert.equal(new Set(screened).size, screened.length);
  for (const id of below) assert.ok(screened.includes(id));
  assert.ok(screened.includes(50_710_011));
  const updated = new Map(
    [...front.hits, ...byId.hits, ...scan.hits].map((hit) => [
      Number(hit.objectID),
      Date.parse(hit.updated_at),
    ]),
  );
  const used = [...top.slice(0, 30), ...followed.map((hit) => Number(hit.objectID)), ...below];
  const line = polled(h.log);
  assert.equal(line["fallbackRequests"], 0);
  assert.equal(line["followedRead"], followed.length);
  assert.equal(line["bulkHits"], used.length);
  const oldest = (ids: readonly number[]) =>
    Math.max(...ids.map((id) => Math.round((recordedAt - (updated.get(id) ?? 0)) / 1000)));
  assert.equal(line["oldestBulkAgeSeconds"], oldest(used));
  // The board's data is minutes old; the followed stories' is as old as their last change.
  assert.equal(line["oldestBoardAgeSeconds"], oldest(top.slice(0, 30)));
  const onBoard = line["oldestBoardAgeSeconds"];
  const all = line["oldestBulkAgeSeconds"];
  assert.ok(typeof onBoard === "number" && typeof all === "number");
  assert.ok(onBoard < 20 * 60 && all > onBoard);
});

test("a sample is stamped with the story's update time, and nothing is appended until that time moves", async () => {
  const h = harness({ productReleases: false });
  h.up.state.board = [1];
  h.up.set(1, { points: 50, comments: 5, updatedAt: START - 7 * MINUTE });
  await h.poll();
  assert.deepEqual((await trackRow(h.state, 1))?.samples, [[START - 7 * MINUTE, 1, 50, 5]]);
  // Unchanged five minutes later: no sample, no write, and the board still shows the story.
  await h.poll({ at: START + STEP });
  assert.equal((await trackRow(h.state, 1))?.samples.length, 1);
  assert.deepEqual(
    (await board(h.state))?.stories.map((one) => [one.id, one.points]),
    [[1, 50]],
  );
  h.up.set(1, { points: 80, comments: 9, updatedAt: START + 2 * MINUTE });
  await h.poll({ at: START + 2 * STEP });
  assert.deepEqual((await trackRow(h.state, 1))?.samples, [
    [START - 7 * MINUTE, 1, 50, 5],
    [START + 2 * MINUTE, 1, 80, 9],
  ]);
  // An older update than the newest sample, as after a fallback, appends nothing either.
  h.up.set(1, { points: 70, comments: 9, updatedAt: START + MINUTE });
  await h.poll({ at: START + 3 * STEP });
  assert.equal((await trackRow(h.state, 1))?.samples.length, 2);
});

test("a board story missing from the front-page response, or with stale data, is read from the official API alone", async () => {
  const h = harness({ top: 4, productReleases: false });
  h.up.state.board = [1, 2, 3, 4];
  for (const id of [1, 2, 4]) h.up.set(id, { points: 10 + id });
  h.up.set(3, { points: 13, updatedAt: START - 21 * MINUTE });
  h.up.state.frontPage = [1, 3, 4];
  await h.poll();
  assert.deepEqual(h.up.kinds(), ["list", "front", "item", "item"]);
  assert.deepEqual(sorted(h.up.read()), [2, 3]);
  for (const id of [1, 2, 3, 4]) {
    assert.deepEqual((await trackRow(h.state, id))?.samples[0], [START, id, 10 + id, 1]);
  }
  assert.equal(polled(h.log)["fallbackRequests"], 2);
  // Twenty minutes old is not stale yet.
  h.up.set(3, { points: 13, updatedAt: START + STEP - 20 * MINUTE + 1 });
  await h.poll({ at: START + STEP });
  assert.deepEqual(h.up.read(), [2]);
});

test("the front-page request down: the whole board is read from the official API and the poll succeeds", async () => {
  for (const failure of [new AppError("timeout", "slow"), "garbage" as const]) {
    const h = harness({ top: 3 });
    h.up.state.board = [1, 2, 3];
    for (const id of [1, 2, 3]) h.up.set(id, { updatedAt: START - MINUTE });
    h.up.state.fails.set("front", failure);
    const summary = await h.poll();
    assert.equal(summary.board, 3);
    assert.equal(summary.cutShort, false);
    assert.deepEqual(sorted(h.up.read()), [1, 2, 3]);
    assert.equal((await trackRow(h.state, 1))?.samples[0]?.[0], START);
    assert.ok(h.log.records.some((record) => record.event === "hn.bulk_failed"));
    assert.equal(polled(h.log)["fallbackRequests"], 3);
  }
});

test("the by-id request down skips the followed stories, and the scan down skips the scan, without failing the poll", async () => {
  const h = harness({ top: 2 });
  h.up.state.board = [1, 2];
  for (const id of [1, 2, 3]) h.up.set(id);
  h.up.set(50, { points: 60, comments: 20 });
  await h.poll();
  assert.equal((await trackRow(h.state, 50))?.belowBoard, true);
  h.up.state.board = [2, 3];
  h.up.state.fails.set("byId", new AppError("upstream_unavailable", "down"));
  h.up.state.fails.set("scan", new AppError("rate_limited", "slow down"));
  const summary = await h.poll({ at: START + STEP });
  assert.equal(summary.cutShort, false);
  assert.deepEqual(h.up.read(), []);
  assert.equal((await trackRow(h.state, 1))?.samples.length, 1);
  assert.equal((await trackRow(h.state, 50))?.samples.length, 1);
  assert.equal((await trackRow(h.state, 3))?.samples.length, 1);
  assert.equal((await board(h.state))?.at, START + STEP);
  h.up.state.fails.clear();
  await h.poll({ at: START + 2 * STEP });
  assert.deepEqual(
    (await trackRow(h.state, 1))?.samples.map(([at, rank]) => [at, rank]),
    [
      [START, 1],
      [START + 2 * STEP, null],
    ],
  );
  assert.equal((await trackRow(h.state, 50))?.samples.length, 2);
});

test("the official list failing fails the poll and writes nothing", async () => {
  const h = harness();
  h.up.state.board = range(1, 30);
  for (const id of range(1, 30)) h.up.set(id);
  await h.poll();
  const held = await board(h.state);
  h.up.state.listFails = new AppError("upstream_unavailable", "down");
  await assert.rejects(h.poll({ at: START + STEP }), (error) => error instanceof AppError);
  assert.deepEqual(h.up.kinds(), ["list"]);
  assert.deepEqual(await board(h.state), held);
  assert.equal((await trackRow(h.state, 1))?.samples.length, 1);
  h.up.state.listFails = null;
  h.up.state.board = [900, ...range(1, 29)];
  h.up.set(900);
  await h.poll({ at: START + 2 * STEP });
  assert.ok((await trackRow(h.state, 900)) !== null);
  assert.equal((await trackRow(h.state, 1))?.samples.length, 2);
});

test("dead and deleted board stories are dropped; an unreadable one is kept", async () => {
  const h = harness({ top: 4, productReleases: false });
  h.up.state.board = [1, 2, 3, 4];
  for (const id of [1, 2, 3, 4]) h.up.set(id);
  await h.poll();
  // Gone from the search API, they are read from the official one, which says why.
  h.up.items.set(1, { id: 1, type: "story", dead: true, time: 1, title: "x" });
  h.up.items.set(2, { deleted: true, id: 2, time: 1, type: "story" });
  h.up.items.set(3, new AppError("upstream_unavailable", "flaky"));
  const second = await h.poll({ at: START + STEP });
  assert.deepEqual(sorted(h.up.read()), [1, 2, 3]);
  assert.equal(second.dropped, 2);
  assert.equal(await trackRow(h.state, 1), null);
  assert.equal(await trackRow(h.state, 2), null);
  assert.equal((await trackRow(h.state, 3))?.samples.length, 1);
  assert.equal((await trackRow(h.state, 4))?.samples.length, 2);
});

test("a story posted at a time no store can hold is skipped, and the next poll still reads", async () => {
  for (const bulk of [true, false]) {
    const h = harness({ top: 2, productReleases: false, ...(bulk ? {} : { bulk: false }) });
    h.up.state.board = [1, 2];
    h.up.set(1, { publishedAt: 1e16 });
    h.up.set(2);
    await h.poll();
    assert.equal(await trackRow(h.state, 1), null);
    await h.poll({ at: START + STEP });
    assert.notEqual(await trackRow(h.state, 2), null);
  }
});

test("a story failing to load is skipped, but every board story failing fails the poll", async () => {
  const h = harness({ top: 3, bulk: false });
  h.up.state.board = [1, 2, 3];
  h.up.set(1);
  h.up.set(2);
  h.up.items.set(3, new AppError("timeout", "slow"));
  const summary = await h.poll();
  assert.equal(summary.board, 2);
  for (const id of [1, 2]) h.up.items.set(id, new AppError("upstream_unavailable", "down"));
  await assert.rejects(h.poll({ at: START + STEP }), (error) => error instanceof AppError);
  const bulk = harness({ top: 3 });
  bulk.up.state.board = [1, 2, 3];
  for (const id of [1, 2, 3]) bulk.up.items.set(id, new AppError("upstream_unavailable", "down"));
  bulk.up.state.fails.set("front", new AppError("upstream_unavailable", "down"));
  await assert.rejects(bulk.poll(), (error) => error instanceof AppError);
});

test("with the search API off, a poll reads the board from the official API and follows nothing", async () => {
  const h = harness({ top: 3, bulk: false });
  h.up.state.board = [1, 2, 3];
  for (const id of [1, 2, 3, 4]) h.up.set(id, { points: 60, comments: 20 });
  await h.poll();
  h.up.state.board = [2, 3, 4];
  await h.poll({ at: START + STEP });
  assert.deepEqual(h.up.kinds(), ["list", "item", "item", "item"]);
  assert.deepEqual(sorted(h.up.read()), [2, 3, 4]);
  assert.equal((await trackRow(h.state, 1))?.samples.length, 1);
  assert.equal(polled(h.log)["bulkHits"], 0);
});

test("a story that leaves the board is followed: sampled off the board, able to qualify as before, and dropped a day after it was posted", async () => {
  const h = harness({ top: 2, productReleases: false });
  const posted = START - HOUR;
  for (const id of [2, 3]) h.up.set(id);
  h.up.set(1, { points: 40, comments: 5, publishedAt: posted });
  h.up.state.board = [1, 2];
  await h.poll();
  // Off the board, it runs hot: two samples at a burst heat open G1 as they would on the board.
  h.up.state.board = [2, 3];
  for (let poll = 1; poll <= 3; poll++) {
    h.up.set(1, { points: 40 + poll * 60, comments: 5 + poll * 30, publishedAt: posted });
    await h.poll({ at: START + poll * STEP });
    assert.equal(h.up.kinds().filter((kind) => kind === "byId").length, 1);
  }
  assert.deepEqual(
    (await publishedRow(h.state, 1))?.samples.map(([, rank]) => rank),
    [1, null, null, null],
  );
  assert.deepEqual(
    h.recording.proposals.map((proposal) => [proposal.key, proposal.facts.gates]),
    [["1", ["G1"]]],
  );
  // Proposed off the board, it keeps the time it was first seen off it.
  assert.equal((await publishedRow(h.state, 1))?.leftAt, START + STEP);

  // A story that stays quiet off the board is followed until it is a day old, then dropped.
  h.up.set(4, { publishedAt: posted });
  h.up.state.board = [4, 2];
  await h.poll({ at: START + 4 * STEP });
  h.up.state.board = [2, 3];
  await h.poll({ at: posted + 24 * HOUR });
  assert.ok(h.up.calls.some((url) => url.includes("story_4")));
  assert.ok((await trackRow(h.state, 4)) !== null);
  const aged = await h.poll({ at: posted + 24 * HOUR + 1 });
  assert.equal(aged.dropped, 1);
  assert.equal(await trackRow(h.state, 4), null);
  assert.ok(!h.up.calls.some((url) => url.includes("story_4")));
});

test("a story records when it was first seen off the board, keeps it while off, and clears it on return, sample or not", async () => {
  const h = harness({ top: 2, productReleases: false });
  for (const id of [2, 3]) h.up.set(id);
  h.up.set(1, { points: 50, comments: 10, publishedAt: START - HOUR, updatedAt: START });
  const at = async (front: number[], step: number) => {
    h.up.state.board = front;
    await h.poll({ at: START + step * STEP });
    return trackRow(h.state, 1);
  };
  assert.equal((await at([1, 2], 0))?.leftAt, null);
  // Its numbers do not move, so no poll below adds a sample: the time alone is written.
  const off = await at([2, 3], 1);
  assert.equal(off?.samples.length, 1);
  assert.equal(off?.leftAt, START + STEP);
  assert.equal((await at([2, 3], 2))?.leftAt, START + STEP);
  const back = await at([1, 2], 3);
  assert.equal(back?.samples.length, 1);
  assert.equal(back?.leftAt, null);
  // Leaving again records the new time.
  assert.equal((await at([2, 3], 4))?.leftAt, START + 4 * STEP);
});

test("a published story that leaves the board with no new sample has its time written and listed", async () => {
  const h = harness({ top: 2, productReleases: false });
  const posted = START - HOUR;
  for (const id of [2, 3]) h.up.set(id);
  h.up.state.board = [1, 2];
  for (let poll = 0; poll < 4; poll++) {
    h.up.set(1, { points: 40 + poll * 60, comments: 5 + poll * 30, publishedAt: posted });
    await h.poll({ at: START + poll * STEP });
  }
  assert.equal(h.recording.proposals.length, 1);
  const before = await publishedRow(h.state, 1);
  assert.equal(before?.leftAt, null);
  // The same numbers, stamped before the newest sample: nothing is appended.
  h.up.set(1, { points: 220, comments: 95, publishedAt: posted, updatedAt: START });
  h.up.state.board = [2, 3];
  await h.poll({ at: START + 4 * STEP });
  const after = await publishedRow(h.state, 1);
  assert.equal(after?.samples.length, before?.samples.length);
  assert.equal(after?.leftAt, START + 4 * STEP);
  assert.equal((await board(h.state))?.left[0]?.leftAt, START + 4 * STEP);
  h.up.state.board = [1, 2];
  await h.poll({ at: START + 5 * STEP });
  assert.equal((await publishedRow(h.state, 1))?.leftAt, null);
  assert.deepEqual((await board(h.state))?.left, []);
});

test("the follow limit keeps published stories first, then the hottest, and drops the rest", async () => {
  const h = harness({ top: 1, followLimit: 3, productReleases: false });
  h.up.state.board = [100];
  h.up.set(100);
  const posted = START - HOUR;
  for (const [id, heat] of [
    [1, 10],
    [2, 50],
    [3, 30],
    [4, 40],
  ] as const) {
    h.up.set(id, { publishedAt: posted });
    await tracked(h.state, id, posted, { heat });
  }
  await h.state.put(PUBLISHED, storyKey(5), {
    id: 5,
    title: "Story 5",
    url: "https://example.com/story/5",
    publishedAt: posted,
    samples: [],
    verdict: null,
    line: [],
    proposedAt: START - MINUTE,
  });
  h.up.set(5, { publishedAt: posted });
  const summary = await h.poll();
  const asked = [
    ...(h.up.calls.find((url) => kindOf(url) === "byId") ?? "").matchAll(/story_(\d+)/gu),
  ];
  assert.deepEqual(
    asked.map((match) => Number(match[1])),
    [5, 2, 4],
  );
  assert.equal(summary.dropped, 2);
  assert.equal(await trackRow(h.state, 1), null);
  assert.equal(await trackRow(h.state, 3), null);
  assert.equal((await publishedRow(h.state, 5))?.samples.length, 1);
});

test("off-board stories expire at five days even when the burst age is longer", async () => {
  const h = harness({ top: 2, productReleases: false, gates: { burst: { maxAgeHours: 168 } } });
  const cutoff = START - 5 * 24 * HOUR;
  h.up.state.board = [100, 101];
  h.up.set(100, { publishedAt: cutoff });
  h.up.set(101);
  for (const [id, publishedAt] of [
    [10, cutoff - 1],
    [11, cutoff],
    [12, cutoff + 1000],
  ] as const) {
    h.up.set(id, { publishedAt });
    await h.state.put(PUBLISHED, storyKey(id), {
      id,
      title: `Story ${id}`,
      url: null,
      publishedAt,
      samples: [],
      verdict: null,
      line: [],
      proposedAt: START - MINUTE,
    });
  }
  await h.poll();
  const byId = h.up.calls.find((url) => kindOf(url) === "byId") ?? "";
  assert.deepEqual(
    [...byId.matchAll(/story_(\d+)/gu)].map((match) => Number(match[1])),
    [12],
  );
  const latest = await board(h.state);
  assert.deepEqual(
    latest?.left.map((row) => row.id),
    [12],
  );
  assert.ok(!Object.hasOwn(latest?.left[0] ?? {}, "publishedAt"));
  assert.deepEqual(
    latest?.stories.map((row) => row.id),
    [100, 101],
  );
  assert.ok(await publishedRow(h.state, 11));
});

test("the product scan never tracks stories five days old, even with a longer scan window", async () => {
  const h = harness({ top: 1, productReleases: { maxAgeHours: 168 } });
  const cutoff = START - 5 * 24 * HOUR;
  h.up.state.board = [100];
  h.up.set(100);
  for (const [id, publishedAt] of [
    [10, cutoff - 1000],
    [11, cutoff],
    [12, cutoff + 1000],
  ] as const) {
    h.up.set(id, { points: 50, comments: 15, publishedAt });
  }
  await h.poll();
  const scan = h.up.calls.find((url) => kindOf(url) === "scan");
  assert.ok(scan !== undefined);
  assert.equal(floorsOf(scan).since, cutoff / 1000);
  assert.equal(await trackRow(h.state, 10), null);
  assert.equal(await trackRow(h.state, 11), null);
  assert.ok(await trackRow(h.state, 12));
});

test("a story back on the board resumes its history, and G3 counts only samples on the board", async () => {
  // Story 1 sits at the top with enough points for G3 and no velocity, so only G3 could open,
  // after six top-ranked samples in a row.
  const h = harness({ top: 2, productReleases: false });
  for (const id of [2, 3]) h.up.set(id);
  let poll = 0;
  const run = async (front: number[], polls: number) => {
    h.up.state.board = front;
    for (let index = 0; index < polls; index++) {
      h.up.set(1, { points: 300 + poll, comments: 10, publishedAt: START - HOUR });
      await h.poll({ at: START + poll * STEP });
      poll += 1;
    }
  };
  await run([1, 2], 3);
  await run([2, 3], 3);
  await run([1, 2], 3);
  const row = await trackRow(h.state, 1);
  assert.deepEqual(
    row?.samples.map(([at, rank]) => [(at - START) / STEP, rank]),
    [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, null],
      [4, null],
      [5, null],
      [6, 1],
      [7, 1],
      [8, 1],
    ],
  );
  assert.equal(h.recording.proposals.length, 0);
  await run([1, 2], 3);
  assert.deepEqual(
    h.recording.proposals.map((proposal) => [proposal.key, proposal.facts.gates]),
    [["1", ["G3"]]],
  );
  assert.equal(poll, 12);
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
  const h = harness({
    relevance: { maxBatch: 50 },
    productReleases: false,
    gates: { sustained: { minPoints: 225 } },
  });
  for (const story of series.stories) {
    h.model.labels.set(story.id, story.relevance ?? "skip");
  }
  // The sparse story was on the board before the series starts, so it is followed off the board
  // and sampled whenever the search API has new numbers for it.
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
      const [at, rank, points, comments] = sample;
      if (rank !== null) ranked.push([rank, story.id]);
      h.up.set(story.id, {
        title: story.title,
        points,
        comments,
        publishedAt: story.publishedAt,
        updatedAt: at,
      });
    }
    h.up.state.board = ranked.toSorted(([a], [b]) => a - b).map(([, id]) => id);
    const before = h.recording.proposals.length;
    await h.poll({ at: poll.at });
    assert.deepEqual(h.up.read(), [], `poll ${index} read every story in bulk`);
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
    const sampled = sparse.samples[index];
    if (sampled !== null && sampled !== undefined) {
      const row = await trackRow(h.state, sparse.id);
      const heat: number | undefined = poll.stories[String(sparse.id)]?.heat;
      assert.ok(heat !== undefined);
      assert.ok(Math.abs((row?.line.at(-1)?.[1] ?? -1) - heat) < 0.05, `heat of 1006 at ${index}`);
    }
  }
  assert.deepEqual(Object.fromEntries(proposedAt), { "1002": 1, "1001": 7, "1003": 12 });
  assert.deepEqual(
    (await trackRow(h.state, sparse.id))?.samples,
    sparse.samples.filter((sample) => sample !== null),
  );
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
    // The numbers have not moved, so no sample is added, but the verdict is written.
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
  // Judged at a poll where its numbers did not move, it qualifies on the sample it has.
  h.model.labels.set(1, "adjacent");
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
            // The launch was posted after its duplicate's page, so it is the newer of the two.
            publishedAt: start - (id === 9003 ? 25 : 1) * HOUR + (id === launch ? MINUTE : 0),
          },
    );
  }
  h.model.labels.set(launch, "core");
  h.model.nominated.add(launch);
  await h.poll({ at: start });
  // One filtered search returns every candidate: no story below the board is requested alone.
  assert.deepEqual(h.up.kinds(), ["list", "front", "scan"]);
  assert.equal((await board(h.state))?.stories.length, 30);
  // The board fills the batch; its last slot goes to the first story found below it.
  assert.equal(h.model.requests[0]?.ids.length, 10);
  assert.equal(h.model.requests[0]?.ids[9], launch);
  await h.poll({ at: start + STEP });
  await h.poll({ at: start + 2 * STEP });
  await h.poll({ at: start + 3 * STEP });
  const [proposal] = h.recording.proposals;
  assert.equal(proposal?.key, String(launch));
  assert.equal(proposal?.facts.productRelease, true);
  assert.deepEqual(proposal?.facts.gates, []);
  assert.deepEqual(proposal?.tags, ["core"]);
  // Never on the board, so it never left it.
  assert.equal((await publishedRow(h.state, launch))?.leftAt, null);
  await h.poll({ at: start + HOUR });
  assert.ok((await trackRow(h.state, 9001)) !== null);
  assert.ok((await trackRow(h.state, 9002)) !== null);
  assert.equal(await trackRow(h.state, 9003), null);
  assert.equal(await trackRow(h.state, 9004), null);
  assert.equal(h.recording.proposals.length, 1);
  const off = harness({ productReleases: false });
  off.clock.set(start);
  off.up.state.board = h.up.state.board;
  for (const id of h.up.state.board) {
    const item = special.get(id);
    off.up.set(id, item === undefined ? { points: 0, comments: 0, url: null } : item);
  }
  await off.poll({ at: start });
  assert.deepEqual(off.up.kinds(), ["list", "front"]);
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

test("a published story off the board is followed and revised; one whose numbers did not move is still checked", async () => {
  const h = harness();
  await published(h, 7, 200);
  h.up.state.board = [8];
  h.up.set(8);
  h.up.set(7, {
    points: 400,
    comments: 260,
    publishedAt: START - HOUR,
    updatedAt: START + 4 * STEP,
  });
  await h.poll({ at: START + 4 * STEP });
  assert.equal(h.recording.revisions.length, 0);
  // Three hours on, the search API has nothing newer, and the discussion has grown since the
  // reading: the story is revised from what it holds.
  const summary = await h.poll({ at: START + 3 * STEP + 3 * HOUR });
  assert.equal(summary.revised, 1);
  assert.ok(h.up.calls.some((url) => url.includes("story_7")));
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

test("a poll cut short by its deadline keeps the board and every row it wrote, and the next poll completes it", async () => {
  const h = harness({ top: 6, fetchConcurrency: 1, bulk: false });
  const front = range(1, 6);
  h.up.state.board = front;
  for (const id of front) h.up.set(id);
  await h.poll();
  const first = await board(h.state);
  const lengths = async () =>
    Promise.all(front.map(async (id) => (await trackRow(h.state, id))?.samples.length));

  // Each request costs a second and the deadline falls during the reads: nothing is written.
  h.up.state.msPerCall = 1000;
  let at = START + STEP;
  const duringReads = await h.poll({ at, deadline: at + 4000 });
  assert.equal(duringReads.cutShort, true);
  assert.ok(h.up.read().length < front.length);
  assert.deepEqual(await board(h.state), first);
  assert.deepEqual(await lengths(), [1, 1, 1, 1, 1, 1]);

  // Each write costs a second and the deadline falls among the writes: the stories written so
  // far keep their new samples, the rest keep the old ones.
  h.up.state.msPerCall = 0;
  h.cost.msPerWrite = 1000;
  at += STEP;
  const duringWrites = await h.poll({ at, deadline: at + 2500 });
  assert.equal(duringWrites.cutShort, true);
  assert.deepEqual(await board(h.state), first);
  assert.deepEqual(await lengths(), [2, 2, 2, 1, 1, 1]);

  h.cost.msPerWrite = 0;
  at += STEP;
  const next = await h.poll({ at });
  assert.equal(next.cutShort, false);
  assert.deepEqual(await lengths(), [3, 3, 3, 2, 2, 2]);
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
    for (const id of born.keys()) {
      const publishedAt = born.get(id) ?? at;
      const age = (at - publishedAt) / HOUR;
      if (age > 30) continue;
      h.up.set(id, { points: Math.round(5 + age * 8), comments: Math.round(age * 3), publishedAt });
    }
    await h.poll({ at });
    assert.ok(h.up.calls.length <= 4, `poll ${poll} made ${h.up.calls.length} requests`);
  }
  const now = START + (hours * 12 - 1) * STEP;
  const rows = (await h.state.list(TRACK, { limit: 100_000 })).map((stored) =>
    trackRowSchema.parse(stored.value),
  );
  // The board, at most `followLimit` stories that left it, and at most a page of the scan's
  // candidates, each at most a day old.
  assert.ok(rows.filter((row) => !row.belowBoard).length <= 30 + 100, `tracked ${rows.length}`);
  assert.ok(rows.filter((row) => row.belowBoard).length <= 100);
  for (const row of rows) {
    assert.ok(now - row.publishedAt <= 24 * HOUR + STEP);
    assert.ok(row.samples.length <= sampleCap(h.config));
  }
  assert.deepEqual(await keys(h.state, META), [BOARD_KEY]);
});

test("each new sample adds to a story's display history, which follows it off the board and onto the board's list of stories that left it", async () => {
  const h = harness({ top: 2, productReleases: false });
  const posted = START - HOUR;
  for (const id of [2, 3]) h.up.set(id);
  h.up.state.board = [1, 2];
  for (let poll = 0; poll < 4; poll++) {
    h.up.set(1, { points: 40 + poll * 60, comments: 5 + poll * 30, publishedAt: posted });
    await h.poll({ at: START + poll * STEP });
  }
  assert.equal(h.recording.proposals.length, 1);
  const onBoard = await board(h.state);
  const row = await publishedRow(h.state, 1);
  // Four samples in the first two 15-minute slots: the latest of each slot is kept.
  assert.deepEqual(
    row?.line.map(([at, , points]) => [(at - START) / MINUTE, points]),
    [
      [10, 160],
      [15, 220],
    ],
  );
  assert.deepEqual(
    onBoard?.stories.find((one) => one.id === 1)?.line,
    row?.line.map(([, heat]) => heat),
  );
  const shown = onBoard?.stories.find((one) => one.id === 1)?.heat ?? -1;
  assert.equal(Math.round(shown * 10) / 10, row?.line.at(-1)?.[1]);
  assert.deepEqual(onBoard?.left, []);

  // Off the board it is followed, and its line keeps growing while its numbers move.
  assert.ok(row);
  const oldPoint = [START + 6 * STEP - 24 * HOUR, 10, 5] as const;
  await h.state.put(PUBLISHED, storyKey(1), { ...row, line: [oldPoint, ...row.line] });
  h.up.state.board = [2, 3];
  h.up.set(1, { points: 260, comments: 130, publishedAt: posted, updatedAt: START + 6 * STEP });
  await h.poll({ at: START + 6 * STEP });
  await h.poll({ at: START + 7 * STEP });
  const departed = await board(h.state);
  const [left] = departed?.left ?? [];
  assert.equal(left?.id, 1);
  assert.equal(left?.points, 260);
  assert.equal(left?.proposedAt, START + 2 * STEP);
  assert.equal(left?.leftAt, START + 6 * STEP);
  assert.equal((await publishedRow(h.state, 1))?.leftAt, START + 6 * STEP);
  const history = (await publishedRow(h.state, 1))?.line ?? [];
  assert.deepEqual(history[0], oldPoint);
  assert.deepEqual(
    left?.line,
    history.slice(1).map(([, heat]) => heat),
  );
  assert.equal(left?.line.length, 3);
  // Unmoved numbers add no point.
  assert.equal((await publishedRow(h.state, 1))?.line.at(-1)?.[0], START + 6 * STEP);
});

test("an entry's pulse follows its display history, set only on polls that add a point", async () => {
  const h = harness({ top: 2, productReleases: false, icon: "/assets/icons/ycombinator.svg" });
  const posted = START - HOUR;
  for (const id of [2, 3]) h.up.set(id);
  h.up.state.board = [1, 2];
  for (let poll = 0; poll < 4; poll++) {
    h.up.set(1, { points: 40 + poll * 60, comments: 5 + poll * 30, publishedAt: posted });
    await h.poll({ at: START + poll * STEP });
  }
  const [entry] = h.recording.list();
  assert.deepEqual(
    [entry?.origin, entry?.figure],
    [{ name: "Hacker News", icon: "/assets/icons/ycombinator.svg" }, null],
  );
  const line = (await publishedRow(h.state, 1))?.line ?? [];
  const expected = { values: line.map(([, heat]) => heat), at: line.at(-1)?.[0] };
  assert.deepEqual(h.recording.pulses.at(-1), { key: "1", pulse: expected });
  assert.deepEqual(entry?.pulse, expected);
  // From the poll that proposed it onwards, every poll that added a sample set the pulse.
  assert.equal(h.recording.pulses.length, 2);

  const before = h.recording.pulses.length;
  h.up.set(1, { points: 220, comments: 95, publishedAt: posted, updatedAt: START + 3 * STEP });
  await h.poll({ at: START + 4 * STEP });
  assert.equal(h.recording.pulses.length, before, "an unmoved story keeps its pulse");
});
