import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId } from "@tracker/engine";
import type { Delivery, Entry, LocaleId, PageContext } from "@tracker/engine";
import { manualClock, memorySourceState, memoryStore } from "@tracker/engine/memory";
import { deliveryRow, entryRow, recordingLogger, testLocale } from "@tracker/engine/testing";
import { formatDateTime } from "@tracker/locale";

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
      qualified: l.qualified.no,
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
    relevance: "core",
    published: true,
    ...partial,
  };
}

interface Counted {
  readonly ctx: PageContext;
  readonly reads: { state: number; entries: number; deliveries: number };
}

async function seeded(
  locale: LocaleId,
  options: { readonly board?: Board | null; readonly now?: number } = {},
): Promise<Counted> {
  const clock = manualClock(options.now ?? NOW);
  const state = memorySourceState(clock)("hn");
  const store = memoryStore();
  const board: Board | null =
    options.board === undefined
      ? { at: NOW - 3 * MINUTE, stories: CASES.map((one, index) => story(one.story, index + 1)) }
      : options.board;
  if (board !== null) await state.put(META, BOARD_KEY, board);
  for (const one of CASES) {
    if (one.entry === undefined) continue;
    const key = String(one.story.id);
    const id = await entryId("hn", key);
    await store.insertEntry(
      entryRow({
        id,
        source: "hn",
        key,
        ...one.entry,
        readRevision: one.entry.status === "queued" ? 0 : 1,
      }),
    );
    for (const delivery of one.deliveries ?? []) {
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
      deliveries: async (key) => {
        reads.deliveries += 1;
        return store.listDeliveries(await entryId("hn", key));
      },
    },
  };
  return { ctx, reads };
}

const page = trendPage(parseConfig({}));
const TREND_URL = new URL("https://news.example.com/s/hn/trend");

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

// Each body row's cells by column label, as text, with the row's raw markup.
function rows(markup: string): { readonly cells: Record<string, string>; readonly raw: string }[] {
  const body = /<tbody>([\s\S]*)<\/tbody>/u.exec(markup)?.[1] ?? "";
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
    assert.ok(markup.includes(`<h1>${labels.title}</h1>`));
    assert.ok(markup.includes(labels.lede));
    const shown = formatDateTime(locale, NOW - 3 * MINUTE, TIME_ZONE);
    assert.ok(text(markup).includes(text(labels.updated.replace("{time}", shown))));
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
      const relevance = labels.relevance[one.story.relevance ?? "unjudged"];
      assert.equal(
        cells[labels.columns.relevance],
        one.story.relevance === undefined ? labels.relevance.core : relevance,
        `relevance ${id}`,
      );
      const listed = expected.timeline === labels.timeline.listed;
      const entryLink = `<a href="/e/${await entryId("hn", String(id))}">`;
      assert.equal(row.raw.includes(entryLink), listed, `entry link ${id}`);
    }
  });
}

test("the trend page shows the score, level, counts and story links", async () => {
  const { ctx } = await seeded("en");
  const found = rows(String((await page.render(ctx, { url: TREND_URL })).html));
  const [first, second, third, fourth] = found;
  assert.equal(first?.cells["Heat"], "12");
  assert.equal(second?.cells["Heat"], "62 H1");
  assert.equal(third?.cells["Heat"], "62 H2");
  assert.equal(fourth?.cells["Heat"], "62 H3");
  assert.equal(first?.cells["Points"], "121");
  assert.equal(first?.cells["Comments"], "41");
  assert.equal(first?.cells["Story"], "Story 101Discussion");
  assert.ok(
    first?.raw.includes(
      `<a href="https://example.com/story/101" rel="noopener noreferrer">Story 101</a>`,
    ),
  );
  assert.ok(
    first?.raw.includes(
      `<a href="https://news.ycombinator.com/item?id=101" rel="noopener noreferrer">Discussion</a>`,
    ),
  );
});

test("a text post links its title to the discussion", async () => {
  const board: Board = {
    at: NOW,
    stories: [story({ id: 201, url: null, title: "Ask HN: something" }, 1)],
  };
  const { ctx } = await seeded("en", { board });
  const [row] = rows(String((await page.render(ctx, { url: TREND_URL })).html));
  assert.equal(row?.cells["Story"], "Ask HN: something");
  assert.ok(row?.raw.includes(`<a href="https://news.ycombinator.com/item?id=201"`));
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
  const { ctx } = await seeded("en", { board: { at: NOW, stories: [] } });
  const markup = String((await page.render(ctx, { url: TREND_URL })).html);
  assert.ok(markup.includes(`<p class="empty">${TREND_LABELS.en.empty}</p>`));
  assert.ok(markup.includes('class="page-meta"'));
  assert.ok(!markup.includes("<table"));
});

test("a render reads the board once, and only qualified stories' entries and notified entries' deliveries", async () => {
  const { ctx, reads } = await seeded("en");
  await page.render(ctx, { url: TREND_URL });
  const qualified = CASES.filter((one) => one.story.published !== false).length;
  const notify = CASES.filter((one) => one.entry?.outcome === "notify").length;
  assert.deepEqual(reads, { state: 1, entries: qualified, deliveries: notify });
  assert.ok(reads.state + reads.entries + reads.deliveries <= 1 + 2 * CASES.length);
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
