import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId } from "@tracker/engine";
import type { Delivery, Entry, LocaleId, PageContext } from "@tracker/engine";
import { manualClock, memorySourceState, memoryStore } from "@tracker/engine/memory";
import { deliveryRow, entryRow, recordingLogger, testLocale } from "@tracker/engine/testing";
import { formatCount, formatDateTime, formatMoment, formatRelativeTime } from "@tracker/locale";

import { parseConfig } from "../config.ts";
import { TREND_LABELS } from "../labels.ts";
import type { TrendLabels } from "../labels.ts";
import { BOARD_KEY, META } from "../state.ts";
import type { Board } from "../state.ts";
import { trendPage } from "./trend.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 1, 3, 0);
const TIME_ZONE = "Asia/Tokyo";
const LOCALES: readonly LocaleId[] = ["en", "ja", "zh-CN"];
const HOSTILE = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;

type Story = Board["stories"][number];
type Left = Board["left"][number];
type EntryState = Pick<Entry, "status" | "outcome" | "tier" | "listedAt">;

interface Case {
  readonly story: Partial<Story> & { readonly id: number };
  // Absent: no entry. Present: the entry's fields that matter here.
  readonly entry?: EntryState;
  readonly deliveries?: readonly Partial<Delivery>[];
  // Each column's expected text, from the labels.
  readonly expect: (labels: TrendLabels) => {
    readonly qualified: string;
    readonly timeline: string;
    readonly notification: string;
  };
}

const LISTED_TIMELINE: EntryState = {
  status: "listed",
  outcome: "timeline",
  tier: null,
  listedAt: NOW - 30 * MINUTE,
};
const LISTED_NOTIFY: EntryState = {
  status: "listed",
  outcome: "notify",
  tier: 2,
  listedAt: NOW - 30 * MINUTE,
};

const notified = (state: Partial<Delivery>): Pick<Case, "entry" | "deliveries"> => ({
  entry: LISTED_NOTIFY,
  deliveries: [state],
});

// Every combination of the three statuses the page keeps apart.
const CASES: readonly Case[] = [
  {
    story: { id: 101, published: false, relevance: null, level: null, heat: 12.4 },
    expect: (l) => ({
      qualified: l.qualified.no,
      timeline: l.timeline.none,
      notification: l.notification.none,
    }),
  },
  {
    story: { id: 102, relevance: "core", level: "H1" },
    entry: { status: "queued", outcome: null, tier: null, listedAt: null },
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.reading,
      notification: l.notification.none,
    }),
  },
  {
    story: { id: 103, relevance: "adjacent", level: "H2" },
    entry: { status: "reading", outcome: null, tier: null, listedAt: null },
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.reading,
      notification: l.notification.none,
    }),
  },
  {
    story: { id: 104, relevance: "unrelated", level: "H3" },
    entry: { status: "discarded", outcome: "discard", tier: null, listedAt: null },
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.discarded,
      notification: l.notification.none,
    }),
  },
  {
    story: { id: 105 },
    entry: { status: "failed", outcome: null, tier: null, listedAt: null },
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.failed,
      notification: l.notification.none,
    }),
  },
  {
    story: { id: 106 },
    entry: LISTED_TIMELINE,
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.none,
    }),
  },
  {
    // An entry being read again stays on the timeline.
    story: { id: 107 },
    entry: { ...LISTED_NOTIFY, status: "reading" },
    deliveries: [{ state: "pending" }],
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.pending,
    }),
  },
  {
    story: { id: 108 },
    ...notified({ state: "sending", attempts: 1 }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.sending,
    }),
  },
  {
    story: { id: 109 },
    ...notified({ state: "sent", dryRun: true, attempts: 1 }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.dryRun,
    }),
  },
  {
    story: { id: 110 },
    ...notified({ state: "sent", providerMessageId: "m-1", attempts: 1 }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.posted,
    }),
  },
  {
    story: { id: 111 },
    ...notified({ state: "sent", providerMessageId: null, attempts: 1 }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.accepted,
    }),
  },
  {
    story: { id: 112 },
    ...notified({ state: "unknown", attempts: 1 }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.unknown,
    }),
  },
  {
    story: { id: 113 },
    ...notified({ state: "failed", lastErrorCode: "upstream_rejected", attempts: 3 }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: `${l.notification.failed}${l.errorCode} upstream_rejected`,
    }),
  },
  {
    story: { id: 114 },
    ...notified({ state: "expired" }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.expired,
    }),
  },
  {
    story: { id: 115 },
    entry: { ...LISTED_NOTIFY, tier: 1 },
    deliveries: [{ state: "skipped", skippedReason: "below_tier", tier: 1 }],
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.skipped.replace("{reason}", l.skipReasons.below_tier),
    }),
  },
  {
    story: { id: 116 },
    ...notified({ state: "skipped", skippedReason: "some.new_reason" }),
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.skipped.replace("{reason}", "some.new_reason"),
    }),
  },
  {
    // Notify, but no route took it: nothing was planned.
    story: { id: 117 },
    entry: LISTED_NOTIFY,
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: l.notification.none,
    }),
  },
  {
    // Two outputs: each row is named by its output.
    story: { id: 118 },
    entry: LISTED_NOTIFY,
    deliveries: [
      { output: "news", state: "sent", dryRun: true, createdAt: NOW - 20 * MINUTE },
      { output: "team", state: "pending", createdAt: NOW - 10 * MINUTE },
    ],
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.listed,
      notification: `news ${l.notification.dryRun}team ${l.notification.pending}`,
    }),
  },
  {
    // Qualified, but its entry cannot be found.
    story: { id: 119 },
    expect: (l) => ({
      qualified: l.qualified.yes,
      timeline: l.timeline.none,
      notification: l.notification.none,
    }),
  },
  {
    story: {
      id: 120,
      published: false,
      title: HOSTILE,
      url: "javascript:alert(3)",
      relevance: "unrelated",
      level: null,
    },
    expect: (l) => ({
      qualified: l.qualified.unrelated,
      timeline: l.timeline.none,
      notification: l.notification.none,
    }),
  },
];

function story(partial: Case["story"], rank: number): Story {
  return {
    rank,
    title: `Story ${partial.id}`,
    url: `https://example.com/story/${partial.id}`,
    discussionUrl: `https://news.ycombinator.com/item?id=${partial.id}`,
    points: 120 + rank,
    comments: 40 + rank,
    heat: 61.6,
    level: "H1",
    line: [40, 50, partial.heat ?? 61.6],
    relevance: "core",
    published: true,
    ...partial,
  };
}

const LEFT_AT = NOW - 6 * 60 * MINUTE;

// Published stories that left the board: only those on the timeline are listed.
const LEFT: readonly {
  readonly story: Partial<Left> & { readonly id: number };
  readonly entry?: EntryState;
}[] = [
  {
    story: { id: 301, heat: 20.4, level: null, line: [70, 88.2, 52, 20.4], leftAt: LEFT_AT },
    entry: LISTED_NOTIFY,
  },
  { story: { id: 302 }, entry: { status: "discarded", outcome: null, tier: null, listedAt: null } },
  { story: { id: 303 } },
  { story: { id: 304, title: HOSTILE, line: [29, 30, 31] }, entry: LISTED_TIMELINE },
  { story: { id: 305, line: [] }, entry: LISTED_TIMELINE },
];

function left(partial: Partial<Left> & { readonly id: number }): Left {
  return {
    title: `Story ${partial.id}`,
    url: `https://example.com/story/${partial.id}`,
    discussionUrl: `https://news.ycombinator.com/item?id=${partial.id}`,
    points: 300,
    comments: 90,
    heat: 31,
    level: null,
    line: [12],
    proposedAt: NOW - 20 * 60 * MINUTE,
    leftAt: null,
    ...partial,
  };
}

interface Counted {
  readonly ctx: PageContext;
  readonly reads: { state: number; entries: number; deliveries: number };
}

async function seeded(
  locale: LocaleId,
  options: {
    readonly board?: Board | null;
    readonly now?: number;
    readonly publishedAt?: Readonly<Record<number, number>>;
  } = {},
): Promise<Counted> {
  const clock = manualClock(options.now ?? NOW);
  const state = memorySourceState(clock)("hn");
  const store = memoryStore();
  const board: Board | null =
    options.board === undefined
      ? {
          at: NOW - 3 * MINUTE,
          stories: CASES.map((one, index) => story(one.story, index + 1)),
          left: LEFT.map((one) => left(one.story)),
        }
      : options.board;
  if (board !== null) await state.put(META, BOARD_KEY, board);
  for (const one of [...CASES, ...LEFT]) {
    if (one.entry === undefined) continue;
    const key = String(one.story.id);
    const id = await entryId("hn", key);
    await store.insertEntry(
      entryRow({
        id,
        source: "hn",
        key,
        publishedAt: options.publishedAt?.[one.story.id] ?? null,
        ...one.entry,
        readRevision: one.entry.status === "queued" ? 0 : 1,
      }),
    );
    for (const delivery of "deliveries" in one ? (one.deliveries ?? []) : []) {
      const output = delivery.output ?? "news";
      await store.insertDelivery(
        deliveryRow({ entryId: id, output, route: `hn>${output}`, tier: 2, ...delivery }),
      );
    }
  }
  const reads = { state: 0, entries: 0, deliveries: 0 };
  const ctx: PageContext = {
    now: () => clock.now(),
    locale: testLocale(locale),
    timeZone: TIME_ZONE,
    log: recordingLogger(),
    sitePath: (path) => path,
    state: {
      get: (partition, key) => {
        reads.state += 1;
        return state.get(partition, key);
      },
      list: (partition, range) => {
        reads.state += 1;
        return state.list(partition, range);
      },
    },
    entries: {
      get: async (key) => {
        reads.entries += 1;
        return store.getEntry(await entryId("hn", key));
      },
      reading: () => Promise.resolve(null),
      deliveries: async (key) => {
        reads.deliveries += 1;
        return store.listDeliveries(await entryId("hn", key));
      },
    },
    identity: null,
  };
  return { ctx, reads };
}

const page = trendPage(parseConfig({}));
const TREND_URL = new URL("https://news.example.com/s/hn/trend?all=1");
const FIRST_EIGHT = new URL("https://news.example.com/s/hn/trend");

const text = (markup: string): string =>
  markup
    .replace(/<[^>]*>/gu, "")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/\s+/gu, " ")
    .trim();

// Each body row of the first table's cells by column label, as text, with the row's raw markup.
function rows(markup: string): { readonly cells: Record<string, string>; readonly raw: string }[] {
  const body = /<tbody>([\s\S]*?)<\/tbody>/u.exec(markup)?.[1] ?? "";
  return [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/gu)].map((row) => {
    const raw = row[1] ?? "";
    const cells: Record<string, string> = {};
    for (const cell of raw.matchAll(/<td data-label="([^"]*)"[^>]*>([\s\S]*?)<\/td>/gu)) {
      cells[cell[1] ?? ""] = text(cell[2] ?? "");
    }
    return { cells, raw };
  });
}

for (const locale of LOCALES) {
  test(`the trend page shows every status combination apart, in ${locale}`, async () => {
    const labels = TREND_LABELS[locale];
    const { ctx } = await seeded(locale);
    const body = await page.render(ctx, { url: TREND_URL });
    assert.equal(body.title, labels.title);
    const markup = String(body.html);
    assert.match(
      markup,
      new RegExp(
        `<h1><svg\\s+class="icon icon-trending-up"[^]*?</svg>\\s*<span>${labels.title}</span></h1>`,
        "u",
      ),
    );
    const shown = formatRelativeTime(locale, NOW - 3 * MINUTE, NOW);
    const updated = labels.updated
      .replace("{count}", String(CASES.length))
      .replace("{time}", shown);
    assert.ok(text(markup).includes(text(updated)), updated);
    assert.ok(!markup.includes('class="notice"'), "a fresh board is not stale");
    for (const column of Object.values(labels.columns)) {
      assert.ok(markup.includes(`<th scope="col"`) && markup.includes(`>${column}</th>`), column);
    }

    const found = rows(markup);
    assert.equal(found.length, CASES.length);
    for (const [index, one] of CASES.entries()) {
      const row = found[index] ?? assert.fail(`no row ${index}`);
      const expected = one.expect(labels);
      const cells = row.cells;
      const id = one.story.id;
      assert.equal(cells[labels.columns.rank], String(index + 1), `rank ${id}`);
      assert.equal(cells[labels.columns.qualified], expected.qualified, `qualified ${id}`);
      assert.equal(cells[labels.columns.timeline], expected.timeline, `timeline ${id}`);
      assert.equal(cells[labels.columns.notification], expected.notification, `notified ${id}`);
      const listed = expected.timeline === labels.timeline.listed;
      const entryLink = `<a class="read read-inside" href="/e/${await entryId("hn", String(id))}"><span class="read-long">${labels.read.inside}</span><span class="read-short">${labels.readShort.inside}</span></a>`;
      assert.equal(row.raw.includes(entryLink), listed, `entry link ${id}`);
      assert.equal(row.raw.match(/href="\/e\//gu)?.length ?? 0, listed ? 1 : 0, `one way in ${id}`);
    }
  });
}

test("the trend page shows each story's line and heat, its counts beside their icons, and where to read it", async () => {
  const { ctx } = await seeded("en");
  const found = rows(String((await page.render(ctx, { url: TREND_URL })).html));
  const [first, second] = found;
  assert.equal(first?.cells["24-hour trend"], "Momentum falling from 40 to 12 12");
  assert.equal(second?.cells["24-hour trend"], "Momentum rising from 40 to 62 62");
  assert.match(first?.raw ?? "", /class="sparkline sparkline-normal sparkline-fit"/u);
  assert.match(second?.raw ?? "", /class="sparkline sparkline-normal sparkline-fit"/u);
  // Both cross the burst gate's heat, 60 by default: y = 2 + 0.4 * 36 on a 40-high line.
  for (const row of [first, second]) {
    assert.match(row?.raw ?? "", /<line\s+class="spark-threshold"[^>]*y1="16.4"/u);
  }
  assert.match(first?.raw ?? "", /class="spark-end spark-under"/u, "12 ends below the heat");
  assert.match(second?.raw ?? "", /class="spark-end"/u, "62 ends above it");
  assert.match(first?.raw ?? "", /<span class="rank">1<\/span>/u);
  const raw = (first?.raw ?? "").replace(/\s+/gu, " ");
  assert.match(raw, /<details class="story" name="trend-story">/u);
  const summary = /<summary>([^]*?)<\/summary>/u.exec(raw)?.[1] ?? assert.fail("no summary");
  assert.equal(text(summary), "Story 101 121 points 41 comments");
  assert.match(summary, /^<span class="story-title" >Story 101<\/span >/u);
  assert.doesNotMatch(summary, /<a /u);
  assert.match(
    summary,
    /<span class="stat" ><svg class="icon icon-flame"[^]*?aria-hidden="true"[^]*?<\/svg><span class="stat-number" >121<\/span ><span class="visually-hidden"> points<\/span><\/span >/u,
  );
  assert.match(
    summary,
    /<span class="stat" ><svg class="icon icon-message-square"[^]*?<\/svg><span class="stat-number" >41<\/span ><span class="visually-hidden"> comments<\/span><\/span >/u,
  );
  assert.match(second?.raw.replace(/\s+/gu, " ") ?? "", /<span class="story-title story-warm" >/u);
  assert.match(
    raw,
    /<\/summary> <p class="read-actions story-actions"><a class="read read-original" href="https:\/\/example.com\/story\/101" rel="noopener noreferrer"><span class="read-long">Read the source<\/span><span class="read-short">Source<\/span><\/a><a class="read read-discussion" href="https:\/\/news.ycombinator.com\/item\?id=101" rel="noopener noreferrer"><span class="read-long">Open the discussion<\/span><span class="read-short">Discussion<\/span><\/a><\/p> <\/details>/u,
  );
});

test("the board shows eight stories and a link to the rest, and every story with ?all", async () => {
  const { ctx } = await seeded("ja");
  const markup = String((await page.render(ctx, { url: FIRST_EIGHT })).html);
  assert.equal(rows(markup).length, 8);
  assert.ok(
    markup.includes(
      `<a class="pill pill-outline" href="/s/hn/trend?all=1">残り ${String(CASES.length - 8)} 件を見る</a>`,
    ),
  );
  const all = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.equal(rows(all).length, CASES.length);
  assert.ok(!all.includes("pill-outline"));
});

test("on a site mounted under a path, the board's own links are under it", async () => {
  const { ctx: root } = await seeded("en");
  const ctx: PageContext = { ...root, sitePath: (path) => `/news${path}` };
  const url = new URL("https://news.example.com/news/s/hn/trend");
  const markup = String((await page.render(ctx, { url })).html);
  const local = [...markup.matchAll(/\bhref="(\/[^"]*)"/gu)].map((match) => match[1] ?? "");
  assert.ok(local.some((path) => /^\/news\/e\/[0-9a-f]{64}$/u.test(path)));
  assert.ok(local.includes("/news/s/hn/trend?all=1"));
  for (const path of local) assert.ok(path.startsWith("/news/"), path);
});

test("a text post opens to its discussion alone when it has one", async () => {
  const board: Board = {
    at: NOW,
    stories: [
      story({ id: 201, url: null, title: "Ask HN: something" }, 1),
      story({ id: 202, url: null, discussionUrl: "javascript:alert(1)" }, 2),
    ],
    left: [],
  };
  const { ctx } = await seeded("en", { board });
  const [row, noDestination] = rows(String((await page.render(ctx, { url: TREND_URL })).html));
  assert.ok(row?.cells["Story"]?.startsWith("Ask HN: something 121 points 41 comments"));
  assert.deepEqual(
    [...(row?.raw ?? "").matchAll(/<a class="read ([a-z-]+)" href="([^"]+)"/gu)].map((m) => [
      m[1],
      m[2],
    ]),
    [["read-discussion", "https://news.ycombinator.com/item?id=201"]],
  );
  assert.match(noDestination?.raw ?? "", /<div class="story">/u);
  assert.doesNotMatch(noDestination?.raw ?? "", /<details|<a /u);
});

test("hostile story titles are escaped and a script address is never a link", async () => {
  const { ctx } = await seeded("en");
  const markup = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.ok(!markup.includes("<script"));
  assert.ok(!markup.includes("<img"));
  assert.ok(!/\son[a-z]+=/u.test(markup.replaceAll("&lt;img src=x onerror=", "")));
  assert.ok(!markup.includes("javascript:"));
  assert.ok(markup.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  const hostile = rows(markup).find((row) => row.raw.includes("&lt;script&gt;"));
  assert.ok(hostile !== undefined);
  assert.ok(!/<a href="[^"]*"[^>]*>&quot;&gt;&lt;script/u.test(hostile.raw));
});

for (const locale of LOCALES) {
  test(`a board older than two poll intervals says so with its time, in ${locale}`, async () => {
    const labels = TREND_LABELS[locale];
    const at = NOW - 3 * MINUTE;
    const fresh = await seeded(locale, { now: at + 10 * MINUTE });
    assert.ok(!String((await page.render(fresh.ctx, { url: TREND_URL })).html).includes("notice"));
    const { ctx } = await seeded(locale, { now: at + 10 * MINUTE + 1 });
    const markup = String((await page.render(ctx, { url: TREND_URL })).html);
    const notice = /<p class="notice" role="status">([\s\S]*?)<\/p>/u.exec(markup)?.[1];
    assert.ok(notice !== undefined);
    const shown = formatDateTime(locale, at, TIME_ZONE);
    assert.equal(text(notice), text(labels.stale.replace("{time}", shown)));
    assert.ok(notice.includes(`<time datetime="${new Date(at).toISOString()}">`));
    assert.equal(rows(markup).length, CASES.length);
  });

  test(`before the first completed poll the page says so, in ${locale}`, async () => {
    const labels = TREND_LABELS[locale];
    const { ctx, reads } = await seeded(locale, { board: null });
    const body = await page.render(ctx, { url: TREND_URL });
    assert.equal(body.title, labels.title);
    const markup = String(body.html);
    assert.ok(markup.includes(`<p class="empty">${labels.empty}</p>`));
    assert.ok(!markup.includes("<table"));
    assert.deepEqual(reads, { state: 1, entries: 0, deliveries: 0 });
  });
}

test("an empty board shows the empty state under its time", async () => {
  const { ctx } = await seeded("en", { board: { at: NOW, stories: [], left: [] } });
  const markup = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.ok(markup.includes(`<p class="empty">${TREND_LABELS.en.empty}</p>`));
  assert.ok(markup.includes('class="edge-title on-gold"'));
  assert.ok(!markup.includes("<table"));
});

test("a render reads the board once, qualified and departed stories' entries, and notified entries' deliveries", async () => {
  const { ctx, reads } = await seeded("en");
  await page.render(ctx, { url: TREND_URL });
  const qualified = CASES.filter((one) => one.story.published !== false).length;
  const notify = [...CASES, ...LEFT].filter((one) => one.entry?.outcome === "notify").length;
  assert.deepEqual(reads, { state: 1, entries: qualified + LEFT.length, deliveries: notify });
});

const fill = (template: string, first: number, latest: number): string =>
  template.replace("{first}", String(first)).replace("{latest}", String(latest));

// The heat line's markup and text alternative, by row.
function lines(markup: string): { readonly label: string; readonly points: number }[] {
  return [...markup.matchAll(/<span class="sparkline[^"]*"\s*>([\s\S]*?)<\/span>/gu)].map(
    (match) => {
      const inner = match[1] ?? "";
      const label = /aria-label="([^"]*)"/u.exec(inner)?.[1] ?? text(inner);
      const points =
        /points="([^"]*)"/u.exec(inner)?.[1]?.split(" ").length ??
        (/class="spark-end[" ]/u.test(inner) ? 1 : 0);
      return { label: text(label), points };
    },
  );
}

for (const locale of LOCALES) {
  test(`each story's heat line is shown beside its heat, with its trend in words, in ${locale}`, async () => {
    const labels = TREND_LABELS[locale];
    const { ctx } = await seeded(locale);
    const markup = String((await page.render(ctx, { url: TREND_URL })).html);
    const board = rows(markup).slice(0, CASES.length);
    assert.equal(board.length, CASES.length);
    for (const row of board) assert.equal(lines(row.raw).length, 1);
    assert.deepEqual(lines(board[0]?.raw ?? "")[0], {
      label: fill(labels.line.falling, 40, 12),
      points: 3,
    });
    assert.deepEqual(lines(board[1]?.raw ?? "")[0], {
      label: fill(labels.line.rising, 40, 62),
      points: 3,
    });

    // Below the board, the stories that left it and are on the timeline, each with its line.
    const head = markup.indexOf(`<h2 id="left-title">${labels.left.title}</h2>`);
    assert.ok(head > markup.indexOf("</table>"), "the list comes after the board");
    assert.ok(markup.includes(labels.left.caption));
    const departed = rows(markup.slice(head));
    assert.deepEqual(
      departed.map((row) => /item\?id=(\d+)/u.exec(row.raw)?.[1]),
      ["301", "304", "305"],
    );
    assert.deepEqual(
      departed.map((row) => lines(row.raw)[0]),
      [
        { label: fill(labels.line.falling, 70, 20), points: 4 },
        { label: fill(labels.line.steady, 29, 31), points: 3 },
        { label: labels.line.empty, points: 0 },
      ],
    );
    for (const row of departed) {
      assert.match(row.raw, /<details class="story" name="trend-story">/u);
      assert.equal(row.cells[labels.columns.timeline], labels.timeline.listed);
      assert.ok(row.raw.includes('<a class="read read-inside" href="/e/'));
    }
    assert.ok(departed[0]?.cells[labels.columns.story]?.includes(formatCount(locale, 300)));
    assert.equal(departed[0]?.cells[labels.columns.qualified], "—");
    // When it left the board, where the board shows the rank; nothing when it is not known.
    assert.equal(
      departed[0]?.cells[labels.columns.rank],
      labels.left.at.replace("{time}", formatMoment(locale, LEFT_AT, TIME_ZONE, NOW)),
    );
    assert.ok(
      departed[0]?.raw.includes(
        `<time datetime="${new Date(LEFT_AT).toISOString()}" title="${formatDateTime(locale, LEFT_AT, TIME_ZONE)}">`,
      ),
    );
    assert.equal(departed[1]?.cells[labels.columns.rank], "");
    // A departed line takes the plain gold above the rule and grey below it, never the strong gold.
    for (const row of departed.slice(0, 2)) assert.match(row.raw, /sparkline-normal/u);
    assert.match(departed[0]?.raw ?? "", /class="spark-over"/u, "70 to 20 crosses the rule");
    assert.match(departed[1]?.raw ?? "", /<g class="spark-under">/u, "29 to 31 stays below it");
  });
}

test("a story with one point on its line shows a dot, and no list appears when no departed story is on the timeline", async () => {
  const board: Board = {
    at: NOW,
    stories: [story({ id: 401, line: [55] }, 1)],
    left: [left({ id: 303 })],
  };
  const { ctx } = await seeded("en", { board });
  const markup = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.deepEqual(lines(markup), [{ label: "Momentum 55, one reading so far", points: 1 }]);
  assert.ok(!markup.includes("<h2"));
});

const rule = (raw: string) => /class="spark-threshold"[^>]*y1="([\d.]+)"/u.exec(raw)?.[1];
const drawn = (part: string) => rows(part).filter((one) => /class="spark-end/u.test(one.raw));

test("every heat line is ruled at the configured floor of heat level H1, on the board and below it", async () => {
  const custom = trendPage(
    parseConfig({
      heatLevels: { h1: 50, h2: 75, h3: 90 },
      gates: { burst: { heat: 70 } },
      push: { borderlineMinHeatLevel: "H2" },
    }),
  );
  const { ctx } = await seeded("en");
  const markup = String((await custom.render(ctx, { url: TREND_URL })).html);
  const head = markup.indexOf('<h2 id="left-title">');
  assert.ok(drawn(markup.slice(0, head)).length > 0);
  assert.ok(drawn(markup.slice(head)).length > 0, "the departed rows take the same rule");
  // y = 2 + (1 - 0.5) * 36, whatever the gates and the notification levels say.
  for (const row of drawn(markup)) assert.equal(rule(row.raw), "20");
  const defaults = String((await page.render(ctx, { url: TREND_URL })).html);
  for (const row of drawn(defaults)) {
    assert.equal(rule(row.raw), "16.4", "60 by default");
  }
});

test("a board stored before departed stories had a left time still renders", async () => {
  const { leftAt: _, ...old } = left({ id: 304 });
  const { ctx } = await seeded("en", { board: { at: NOW, stories: [], left: [old as Left] } });
  const markup = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.ok(markup.includes(TREND_LABELS.en.left.title));
  assert.ok(!markup.includes("Left "));
});

test("stale boards omit old entries using publication time and preserve the legacy shape", async () => {
  const cutoff = NOW - 5 * 24 * 60 * MINUTE;
  const { ctx, reads } = await seeded("ja", {
    board: {
      at: NOW - 60 * MINUTE,
      stories: [],
      left: [
        left({ id: 301, title: "Expired published story" }),
        left({ id: 304, proposedAt: cutoff - 1, title: "Expired legacy story" }),
        left({ id: 305, title: "Recent published story" }),
      ],
    },
    publishedAt: { 301: cutoff, 305: cutoff + 1 },
  });
  const markup = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.doesNotMatch(markup, /Expired (published|legacy) story/u);
  assert.match(markup, /Recent published story/u);
  assert.equal(reads.entries, 2);
});

test("a board that fails its schema is an error, not a page", async () => {
  const { ctx } = await seeded("en", { board: null });
  const broken: PageContext = {
    ...ctx,
    state: {
      get: async () => ({ key: BOARD_KEY, value: { at: "yesterday" }, version: 1 }),
      list: async () => [],
    },
  };
  await assert.rejects(page.render(broken, { url: TREND_URL }), { code: "invalid_data" });
});

test("the page is in the navigation in every locale", () => {
  assert.deepEqual(page.nav, {
    en: TREND_LABELS.en.nav,
    ja: TREND_LABELS.ja.nav,
    "zh-CN": TREND_LABELS["zh-CN"].nav,
  });
});
