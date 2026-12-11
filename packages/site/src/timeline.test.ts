import assert from "node:assert/strict";
import { test } from "node:test";

import type { EngineStore, Entry, LocaleId, Source, SourcePanel, Tier } from "@tracker/engine";
import { manualClock, memorySourceState, memoryStore } from "@tracker/engine/memory";
import { documentRow, entryRow, fakeHash, readingRow } from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import { pack } from "@tracker/locale";
import { html, toSafeHtml } from "@tracker/ui";

import { PAGE_SIZE, firstSentence, firstSentenceProse } from "./pages/timeline.ts";
import { createSite } from "./site.ts";
import type { SiteOptions } from "./site.ts";

const ORIGIN = "https://news.example.org";
const MINUTE = 60_000;
const HOSTILE = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;

// 2026-01-02 12:00 in Tokyo, 03:00 UTC.
const NOW = Date.UTC(2026, 0, 2, 3, 0);
const tokyo = (day: number, hour: number, minute = 0): number =>
  Date.UTC(2026, 0, day, hour - 9, minute);

interface Seed {
  readonly key: string;
  readonly source?: string;
  readonly listedAt: number;
  readonly tier?: Tier | null;
  readonly headline?: string;
  readonly summary?: string;
  readonly origin?: Entry["origin"];
  readonly figure?: string | null;
  readonly pulse?: readonly number[];
  readonly url?: string;
}

async function seed(store: EngineStore, item: Seed): Promise<string> {
  const from = item.source ?? "alpha";
  const readingId = fakeHash(`reading:${from}:${item.key}`);
  const tier = item.tier ?? null;
  const entry = entryRow({
    key: item.key,
    source: from,
    status: "listed",
    outcome: tier === null ? "timeline" : "notify",
    tier,
    readRevision: 1,
    readingId,
    listedAt: item.listedAt,
    ...(item.origin === undefined ? {} : { origin: item.origin }),
    ...(item.url === undefined ? {} : { url: item.url }),
    figure: item.figure ?? null,
  });
  await store.insertEntry(entry);
  if (item.pulse !== undefined) {
    await store.setEntryPulse(entry.id, { values: [...item.pulse], at: item.listedAt });
  }
  await store.putReading(
    readingRow({
      id: readingId,
      entryId: entry.id,
      document: documentRow({
        headline: item.headline ?? `Headline ${item.key}`,
        summary: item.summary ?? `First of ${item.key}. Second sentence.`,
      }),
    }),
  );
  return entry.id;
}

function source(id: string, title: string, panel?: SourcePanel): Source<unknown, unknown> {
  return {
    id,
    pollEveryMinutes: 5,
    facts: { parse: (value: unknown) => value } as never,
    judgment: { parse: (value: unknown) => value } as never,
    rule: { id: `${id}.rule`, version: "1" },
    title: { en: title, ja: `${title}（ja）`, "zh-CN": `${title}（zh）` },
    read: () => Promise.reject(new AppError("internal", "not read here")),
    decide: () => ({ outcome: "timeline", reasons: [] }),
    ...(panel === undefined ? {} : { panels: { timeline: panel } }),
  };
}

function panelOf(title: string, items: string | null): SourcePanel {
  return {
    render: async () =>
      items === null
        ? null
        : {
            title,
            html: await toSafeHtml(
              html`<ul class="figure-list">
                <li>${items}</li>
              </ul>`,
            ),
          },
  };
}

function site(store: EngineStore, overrides: Partial<SiteOptions> = {}) {
  const clock = manualClock(NOW);
  return createSite({
    store,
    locale: pack("en"),
    siteOrigin: ORIGIN,
    clock,
    timeZone: "Asia/Tokyo",
    state: memorySourceState(clock),
    sources: [source("alpha", "Releases"), source("beta", "Community")],
    ...overrides,
  });
}

// The body with every run of white space made one space, as the formatter breaks long tags.
async function get(handler: (request: Request) => Promise<Response>, path: string) {
  const response = await handler(new Request(new URL(path, ORIGIN)));
  return { response, body: (await response.text()).replaceAll(/\s+/gu, " ") };
}

const heroHeadline = (body: string): string | null =>
  /<h2 class="hero-title">([^<]*)<\/h2>/u.exec(body)?.[1] ?? null;

const rowHeadlines = (body: string): string[] =>
  [...body.matchAll(/<a class="row-link" href="[^"]+">([^<]*)<\/a>/gu)].map((m) => m[1] ?? "");

const dayTitles = (body: string): string[] =>
  [...body.matchAll(/<h2 class="day-title">([^<]*)<\/h2>/gu)].map((m) => m[1] ?? "");

const nextLink = (body: string): string | null =>
  /href="([^"]+)"\s+rel="next"/u.exec(body)?.[1]?.replaceAll("&amp;", "&") ?? null;

test("the hero is the newest entry of the highest tier listed today, and it leaves the list", async () => {
  const store = memoryStore();
  await seed(store, { key: "one", tier: 1, listedAt: tokyo(2, 11) });
  await seed(store, { key: "two-old", tier: 2, listedAt: tokyo(2, 8) });
  await seed(store, { key: "two-new", tier: 2, listedAt: tokyo(2, 10) });
  await seed(store, { key: "none", tier: null, listedAt: tokyo(2, 11, 30) });
  await seed(store, { key: "three-yesterday", tier: 3, listedAt: tokyo(1, 23) });
  const { body } = await get(site(store), "/");
  assert.equal(heroHeadline(body), "Headline two-new");
  assert.deepEqual(rowHeadlines(body), [
    "Headline none",
    "Headline one",
    "Headline two-old",
    "Headline three-yesterday",
  ]);
  assert.match(body, /<span class="hero-date">Fri, Jan 2<\/span>/u);
  assert.match(body, /<p class="hero-summary">First of two-new\.<\/p>/u);
  assert.match(body, /class="hero-kicker"> <span class="signal signal-2"/u);
});

test("without a tiered entry today, the hero is the newest tier-3 entry of the last 24 hours", async () => {
  const store = memoryStore();
  await seed(store, { key: "untiered-today", tier: null, listedAt: tokyo(2, 9) });
  await seed(store, { key: "three-recent", tier: 3, listedAt: tokyo(1, 13) });
  await seed(store, { key: "two-recent", tier: 2, listedAt: tokyo(1, 20) });
  assert.equal(heroHeadline((await get(site(store), "/")).body), "Headline three-recent");

  const stale = memoryStore();
  await seed(stale, { key: "three-old", tier: 3, listedAt: tokyo(1, 11) });
  await seed(stale, { key: "two-recent", tier: 2, listedAt: tokyo(1, 20) });
  const { body } = await get(site(stale), "/");
  assert.equal(heroHeadline(body), null);
  assert.doesNotMatch(body, /class="hero|class="top/u);
  assert.deepEqual(rowHeadlines(body), ["Headline two-recent", "Headline three-old"]);
});

test("the hero names its origin and figure above the headline, and links to the entry and the original", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    key: "tool",
    tier: 3,
    listedAt: tokyo(2, 10),
    origin: { name: "Tool", icon: null },
    figure: "2.4.0",
    url: "https://example.com/release",
  });
  const { body } = await get(site(store), "/");
  // Its first paint waits for the end of the list, so a step back down the list is captured
  // once the browser has restored the scroll.
  assert.match(body, /<link rel="expect" href="#stream-end" blocking="render" \/>/u);
  assert.match(body, /<\/div>\s*<span id="stream-end" hidden><\/span>\s*<\/div>\s*<\/main>/u);
  const entry = await get(site(store), `/e/${id}`);
  assert.match(
    entry.body,
    /<link rel="expect" href="#main" blocking="render" \/>/u,
    "other pages still wait for their main alone",
  );
  assert.match(
    body,
    /<p class="hero-source"><span class="origin"\s*><span class="tile"\s*><\/span\s*><span class="origin-name">Tool 2\.4\.0<\/span><\/span\s*><\/p> <h2 class="hero-title">/u,
  );
  assert.ok(body.includes(`<a class="read read-inside" href="/e/${id}">Read the key points</a>`));
  assert.match(
    body,
    /<a class="read read-original" href="https:\/\/example.com\/source" rel="noopener noreferrer">Read the source<\/a>/u,
  );
});

test("days are grouped in the deployment's time zone, across the UTC date line", async () => {
  const store = memoryStore();
  // 00:30 on January 2 in Tokyo is still January 1 in UTC; 23:30 on January 1 is too.
  await seed(store, { key: "after-midnight", listedAt: tokyo(2, 0, 30) });
  await seed(store, { key: "before-midnight", listedAt: tokyo(1, 23, 30) });
  await seed(store, { key: "older", listedAt: tokyo(0, 19) });
  const { body } = await get(site(store), "/");
  assert.deepEqual(dayTitles(body), ["Today", "Yesterday", "Wed, Dec 31"]);
  assert.match(
    body,
    /<time class="row-time latin" datetime="2026-01-01T15:30:00.000Z"\s*>00:30<\/time/u,
  );
  for (const [locale, today, yesterday, older] of [
    ["ja", "今日", "昨日", "12月31日（水）"],
    ["zh-CN", "今天", "昨天", "12月31日 周三"],
  ] as const) {
    const localized = await get(site(store, { locale: pack(locale) }), "/");
    assert.deepEqual(dayTitles(localized.body), [today, yesterday, older], locale);
  }
});

test("a row shows the pulse as a line with its latest value, else the figure, else nothing", async () => {
  const store = memoryStore();
  await seed(store, { key: "pulse", listedAt: tokyo(2, 9), pulse: [10, 50, 91.6], figure: "9.9" });
  await seed(store, { key: "figure", listedAt: tokyo(2, 8), figure: "0.52" });
  await seed(store, { key: "plain", listedAt: tokyo(2, 7) });
  const { body } = await get(site(store), "/");
  const rows = body.split('<li class="row">').slice(1);
  assert.equal(rows.length, 3);
  assert.match(rows[0] ?? "", /class="sparkline sparkline-strong"/u);
  assert.match(rows[0] ?? "", /aria-label="Momentum rising from 10 to 92"/u);
  assert.match(
    rows[0] ?? "",
    /<span class="visually-hidden">Momentum <\/span><span\s+class="pulse-number latin"\s*>92<\/span/u,
  );
  assert.doesNotMatch(rows[0] ?? "", /row-figure/u);
  assert.match(rows[1] ?? "", /<span class="row-metric row-figure latin">0\.52<\/span>/u);
  assert.doesNotMatch(rows[2] ?? "", /row-metric/u);
  assert.match(rows[2] ?? "", /<p class="row-summary">First of plain\.<\/p>/u);
});

test("a source's pulse threshold rules every line of its rows on the whole pulse scale", async () => {
  const store = memoryStore();
  const lines = {
    cross: [40, 70, 50],
    under: [10, 30],
    over: [85, 64],
    level: [60, 60],
    one: [72],
  };
  let hour = 12;
  for (const [key, pulse] of Object.entries(lines)) {
    hour -= 1;
    await seed(store, { key, source: "beta", listedAt: tokyo(2, hour), pulse });
  }
  await seed(store, { key: "plain", source: "alpha", listedAt: tokyo(2, 1), pulse: [40, 70, 50] });
  const sources = [
    source("alpha", "Releases"),
    { ...source("beta", "Community"), pulseThreshold: 60 },
  ];
  const { body } = await get(site(store, { sources }), "/");
  const rows = body.split('<li class="row">').slice(1);
  assert.equal(rows.length, 6);
  const [cross, under, over, level, one, plain] = rows;
  // On 0 to 100: y = 2 + (1 - 0.6) * 28, whatever range the line itself covers.
  for (const row of [cross, under, over, level, one]) {
    assert.match(row ?? "", /<line class="spark-threshold" [^>]*y1="13.2"/u);
  }
  assert.match(cross ?? "", /<svg class="spark-over"/u);
  assert.match(cross ?? "", /class="spark-end spark-under"/u, "50 ends below 60");
  assert.match(cross ?? "", /points="2,18.8 52,10.4 102,16"/u);
  assert.match(under ?? "", /<g class="spark-under">/u);
  assert.match(under ?? "", /class="spark-end spark-under"/u);
  for (const row of [over, level, one]) {
    assert.doesNotMatch(row ?? "", /spark-under|spark-over/u);
  }
  assert.doesNotMatch(one ?? "", /<polyline/u);
  // A source without one keeps its line on the line's own range, as before.
  assert.doesNotMatch(plain ?? "", /spark-threshold|spark-under/u);
  assert.match(plain ?? "", /points="2,30 52,2 102,20.7"/u);
  assert.match(cross ?? "", /aria-label="Momentum rising from 40 to 50"/u);
});

test("a row's origin shows its icon over the generic tile, or the tile alone", async () => {
  const store = memoryStore();
  await seed(store, {
    key: "icon",
    listedAt: tokyo(2, 9),
    origin: { name: "Iconic", icon: "/assets/icons/missing.png" },
  });
  await seed(store, { key: "bare", listedAt: tokyo(2, 8), origin: { name: "Bare", icon: null } });
  const { body } = await get(site(store), "/");
  const rows = body.split('<li class="row">').slice(1);
  assert.match(
    rows[0] ?? "",
    /<span class="tile"\s*><img\s+src="\/assets\/icons\/missing.png\?v=20261211c"\s+alt=""/u,
  );
  assert.match(rows[0] ?? "", /<span class="origin-name">Iconic<\/span>/u);
  assert.match(rows[1] ?? "", /<span class="tile"\s*>\s*<\/span/u);
});

test("the filters are plain links, one per source by its title, and keep to that source while paging", async () => {
  const store = memoryStore();
  for (let i = 0; i < PAGE_SIZE + 3; i += 1) {
    await seed(store, {
      key: `a${String(i).padStart(2, "0")}`,
      source: "alpha",
      listedAt: tokyo(1, 0) + i * MINUTE,
    });
  }
  await seed(store, { key: "b0", source: "beta", listedAt: tokyo(1, 6) });
  const handler = site(store);
  const all = await get(handler, "/");
  assert.match(
    all.body,
    /<a class="filter" href="\/" aria-current="page"\s*><span class="filter-label">All<\/span><\/a/u,
  );
  assert.match(
    all.body,
    /<a class="filter" href="\/\?source=alpha"\s*><span class="filter-label">Releases<\/span><\/a/u,
  );
  assert.match(
    all.body,
    /<a class="filter" href="\/\?source=beta"\s*><span class="filter-label">Community<\/span><\/a/u,
  );

  const beta = await get(handler, "/?source=beta");
  assert.deepEqual(rowHeadlines(beta.body), ["Headline b0"]);
  assert.match(beta.body, /href="\/\?source=beta" aria-current="page"/u);

  const alpha = await get(handler, "/?source=alpha");
  assert.equal(rowHeadlines(alpha.body).length, PAGE_SIZE);
  const next = nextLink(alpha.body);
  assert.ok(next?.startsWith("/?source=alpha&cursor="), next ?? "no next");
  const second = await get(handler, next ?? "");
  assert.deepEqual(rowHeadlines(second.body), ["Headline a02", "Headline a01", "Headline a00"]);
  assert.match(
    second.body,
    /<a class="pill pill-outline" href="\/\?source=alpha">Newest items<\/a>/u,
  );
  assert.equal(nextLink(second.body), null);

  assert.equal((await get(handler, "/?source=gamma")).response.status, 404);
  assert.equal((await get(handler, "/?source=")).response.status, 404);
  assert.equal((await get(handler, "/?cursor=nonsense")).response.status, 404);
});

test("the filters sit apart from the list they switch, so a script can swap the list alone", async () => {
  const store = memoryStore();
  await seed(store, { key: "a0", source: "alpha", listedAt: tokyo(1, 0) });
  const handler = site(store);
  for (const path of ["/", "/?source=alpha", "/?source=beta"]) {
    const { body } = await get(handler, path);
    const stream = body.slice(body.indexOf('<div class="stream">'));
    assert.match(
      stream,
      /^<div class="stream">\s*<nav class="filters"[^>]*>[\s\S]*?<\/nav>\s*<div class="stream-body">/u,
      path,
    );
    assert.equal(body.match(/class="stream-body"/gu)?.length, 1, path);
    const inside = stream.slice(stream.indexOf('<div class="stream-body">'));
    assert.doesNotMatch(inside, /class="filters"/u, path);
    assert.match(inside, path === "/?source=beta" ? /class="empty"/u : /class="day"/u, path);
    assert.equal(body.match(/id="stream-end"/gu)?.length, 1, `an empty list still ends: ${path}`);
  }
});

test("paging walks every entry newest first, and the hero appears on no page of the list", async () => {
  const store = memoryStore();
  const total = PAGE_SIZE * 2 + 5;
  for (let i = 0; i < total; i += 1) {
    await seed(store, {
      key: `k${String(i).padStart(2, "0")}`,
      listedAt: tokyo(2, 0) + i * MINUTE,
    });
  }
  await seed(store, { key: "hero", tier: 3, listedAt: tokyo(2, 0) + 10 * MINUTE + 30_000 });
  const handler = site(store);
  const seen: string[] = [];
  let path: string | null = "/";
  let pages = 0;
  while (path !== null) {
    const { response, body } = await get(handler, path);
    assert.equal(response.status, 200);
    assert.equal(body.includes('class="hero'), pages === 0);
    seen.push(...rowHeadlines(body));
    path = nextLink(body);
    pages += 1;
  }
  assert.equal(pages, 3);
  assert.ok(!seen.includes("Headline hero"));
  assert.deepEqual(
    seen,
    Array.from({ length: total }, (_, i) => `Headline k${String(total - 1 - i).padStart(2, "0")}`),
  );
});

test("the first panel that renders sits beside the hero; with none, the hero takes the width", async () => {
  const store = memoryStore();
  await seed(store, { key: "hero", tier: 3, listedAt: tokyo(2, 9) });
  const failing: SourcePanel = { render: () => Promise.reject(new Error("broken")) };
  const withPanel = site(store, {
    sources: [
      source("alpha", "A", failing),
      source("beta", "B", panelOf("Empty", null)),
      source("gamma", "C", panelOf(`Watched ${HOSTILE}`, "1.0")),
      source("delta", "D", panelOf("Second", "2.0")),
    ],
  });
  const { body } = await get(withPanel, "/");
  assert.match(body, /<section class="top">/u);
  assert.match(body, /<h2 id="board-title" class="board-title">Watched &quot;&gt;&lt;script&gt;/u);
  assert.match(body, /<ul class="figure-list"> ?<li>1\.0<\/li> ?<\/ul>/u);
  assert.doesNotMatch(body, /Second/u);

  const without = await get(site(store), "/");
  assert.doesNotMatch(without.body, /class="board/u);
  assert.match(without.body, /<section class="top">/u);

  const second = memoryStore();
  await seed(second, { key: "x", listedAt: tokyo(1, 1) });
  const panelOnly = await get(
    site(second, { sources: [source("alpha", "A", panelOf("P", "1"))] }),
    "/",
  );
  assert.match(panelOnly.body, /<section class="top top-panel">/u);
});

test("a site whose source fills a panel needs a state reader", () => {
  assert.throws(
    () =>
      createSite({
        store: memoryStore(),
        locale: pack("en"),
        siteOrigin: ORIGIN,
        clock: manualClock(NOW),
        sources: [source("alpha", "A", panelOf("P", "1"))],
      }),
    { code: "invalid_config" },
  );
});

test("hostile text and addresses in an entry are neutralized on the timeline", async () => {
  const store = memoryStore();
  await seed(store, {
    key: "hostile",
    tier: 3,
    listedAt: tokyo(2, 9),
    headline: HOSTILE,
    summary: HOSTILE,
    origin: { name: HOSTILE, icon: null },
    figure: `"><b>`,
  });
  await seed(store, {
    key: "row",
    listedAt: tokyo(2, 8),
    headline: HOSTILE,
    origin: { name: HOSTILE, icon: null },
  });
  const { body } = await get(site(store), "/");
  assert.doesNotMatch(body, /<script(?! src="\/assets\/site\.)|<img src=x|<b>/u);
  assert.match(body, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/u);
});

test("every locale renders the timeline's own words", async () => {
  const store = memoryStore();
  await seed(store, { key: "hero", tier: 3, listedAt: tokyo(2, 9) });
  await seed(store, { key: "row", tier: 1, listedAt: tokyo(2, 8), pulse: [20, 40] });
  const words: Readonly<Record<LocaleId, readonly string[]>> = {
    ja: ["今日の必読", "要点を読む", "すべて", "今日", "勢い ", "Releases（ja）", "注目"],
    "zh-CN": ["今日必读", "阅读要点", "全部", "今天", "热度 ", "Releases（zh）", "关注"],
    en: [
      "Today’s must-read",
      "Read the key points",
      "All",
      "Today",
      "Momentum ",
      "Releases",
      "Notable",
    ],
  };
  for (const [locale, expected] of Object.entries(words) as [LocaleId, readonly string[]][]) {
    const { body } = await get(site(store, { locale: pack(locale) }), "/");
    for (const word of expected) assert.ok(body.includes(word), `${locale}: ${word}`);
    assert.doesNotMatch(body, /熱度|熱量/u);
  }
});

test("the first sentence is cut at the locale's sentence boundary", () => {
  assert.equal(
    firstSentence("ja", "長い作業を分けて任せられます。フックの設定は変わります。"),
    "長い作業を分けて任せられます。",
  );
  assert.equal(firstSentence("en", "It ships. Then more."), "It ships.");
  assert.equal(firstSentence("zh-CN", "没有句号"), "没有句号");
});

test("the first sentence never ends inside a code span", () => {
  assert.equal(firstSentence("en", "Run `a. b` to start. Then more."), "Run `a. b` to start.");
  assert.equal(firstSentence("en", "Set `x`. Then `y`."), "Set `x`.");
  assert.equal(firstSentence("en", "Run ``a. b`c`` now. More."), "Run ``a. b`c`` now.");
  assert.equal(firstSentence("en", "Run ```a. b``c``` now. More."), "Run ```a. b``c``` now.");
});

test("a backtick that opens no span does not stretch the first sentence", () => {
  assert.equal(firstSentence("en", "A stray ` here. And more."), "A stray ` here.");
  assert.equal(firstSentence("en", "Don`t stop. Then more."), "Don`t stop.");
  assert.equal(firstSentence("en", "Blank `  ` span. More."), "Blank `  ` span.");
});

test("the timeline sets a headline's and a summary's code spans as code, and escapes inside them", async () => {
  const store = memoryStore();
  await seed(store, {
    key: "hero",
    tier: 3,
    listedAt: tokyo(2, 9),
    headline: "TinyGo `0.45.0` ships",
    summary: `Adds \`reflect\` and \`${HOSTILE}\`. More.`,
  });
  await seed(store, { key: "row", listedAt: tokyo(2, 8), headline: "Use `/config` and `` ` ``" });
  const { body } = await get(site(store), "/");
  assert.match(body, /<h2 class="hero-title">TinyGo <code>0\.45\.0<\/code> ships<\/h2>/u);
  assert.match(
    body,
    /<p class="hero-summary">Adds <code>reflect<\/code> and <code>&quot;&gt;&lt;script&gt;/u,
  );
  assert.match(body, /Use <code>\/config<\/code> and <code>`<\/code><\/a>/u);
  assert.doesNotMatch(body, /<script(?! src="\/assets\/site\.)|<img src=x/u);
});

test("an entry without a reading shows its own title as it is", async () => {
  const store = memoryStore();
  const entry = entryRow({
    key: "bare",
    status: "listed",
    outcome: "timeline",
    listedAt: tokyo(2, 9),
    title: "Show HN: `x` tool",
  });
  await store.insertEntry(entry);
  const { body } = await get(site(store), "/");
  assert.match(body, /Show HN: `x` tool/u);
});

test("a sentence cut from inside a rejected pair keeps the parse of the whole summary", async () => {
  const summary = `\`\`a \`x\`. B${"b".repeat(210)}\`\``;
  assert.equal(firstSentence("en", summary), "``a `x`.");
  assert.equal(String(await firstSentenceProse("en", summary)), "``a `x`.");
  const store = memoryStore();
  await seed(store, { key: "hero", tier: 3, listedAt: tokyo(2, 9), summary });
  await seed(store, { key: "row", listedAt: tokyo(2, 8), summary });
  const { body } = await get(site(store), "/");
  assert.match(body, /<p class="hero-summary">``a `x`\.<\/p>/u);
  assert.match(body, /<p class="row-summary">``a `x`\.<\/p>/u);
  assert.doesNotMatch(body, /<code>x<\/code>/u);
});

test("a sentence with a code span renders it from the whole text's parse", async () => {
  assert.equal(
    String(await firstSentenceProse("en", "  Run `a. b` to start. Then `c`.")),
    "Run <code>a. b</code> to start.",
  );
});
