import assert from "node:assert/strict";
import { test } from "node:test";

import type { Digest, DigestBody, EngineStore, Issue } from "@tracker/engine";
import { manualClock, memoryStore } from "@tracker/engine/memory";
import { TEST_EPOCH, fakeHash, issueRow } from "@tracker/engine/testing";
import { pack } from "@tracker/locale";

import { createSite } from "./site.ts";

const ORIGIN = "https://news.example.org";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOSTILE = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;

function digestOf(id: string, every: "day" | "week"): Digest {
  return {
    id,
    title: {
      "zh-CN": every === "day" ? "日报" : "周报",
      ja: every === "day" ? "日報" : "週報",
      en: every === "day" ? "Daily brief" : "Weekly report",
    },
    schedule:
      every === "day"
        ? {
            every,
            closesAt: "07:30",
            writeAfterMinutes: 0,
            publishAfterMinutes: 30,
            staleAfterHours: 4,
          }
        : {
            every,
            weekday: 1,
            closesAt: "00:00",
            writeAfterMinutes: 300,
            publishAfterMinutes: 300,
            staleAfterHours: 24,
          },
    write: async () => ({ kind: "nothing", reason: "unused" }),
  };
}

const DAILY = digestOf("daily", "day");
const WEEKLY = digestOf("weekly", "week");
const ENTRY = fakeHash("entry");

function body(headline: string, lede: string | null = null): DigestBody {
  return {
    headline,
    lede,
    sections: [
      {
        heading: "Agents",
        paragraphs: [
          {
            text: "Tool `v2` ships an agent mode.",
            refs: [{ entry: ENTRY, label: "Tool v2 ships" }],
          },
          { text: "Nothing to link here.", refs: [] },
        ],
      },
      { heading: "Models", paragraphs: [{ text: "A model got cheaper.", refs: [] }] },
    ],
  };
}

// A written issue for the day `period`, whose window closes that morning at 07:30 JST.
function written(period: string, overrides: Partial<Issue> = {}): Issue {
  const windowEnd = Date.parse(`${period}T07:30:00+09:00`);
  return issueRow({
    digest: "daily",
    period,
    windowStart: windowEnd - DAY,
    windowEnd,
    publishAt: windowEnd + 30 * 60_000,
    staleAt: windowEnd + 4 * HOUR,
    state: "written",
    wakeAt: null,
    body: body(`Headline ${period}`),
    itemCount: 3,
    writtenAt: windowEnd,
    sendState: "sent",
    ...overrides,
  });
}

function site(
  store: EngineStore,
  now: number,
  locale: "en" | "zh-CN" | "ja" = "en",
  timeZone = "Asia/Tokyo",
) {
  return createSite({
    store,
    locale: pack(locale),
    siteOrigin: ORIGIN,
    timeZone,
    clock: manualClock(now),
    digests: [DAILY, WEEKLY],
  });
}

async function get(
  handler: (request: Request) => Promise<Response>,
  path: string,
): Promise<{ readonly status: number; readonly body: string }> {
  const response = await handler(new Request(new URL(path, ORIGIN)));
  return { status: response.status, body: await response.text() };
}

function links(page: string): (string | undefined)[] {
  return [...page.matchAll(/<a class="row-link" href="\/d\/daily\/([^"]+)"/gu)].map((m) => m[1]);
}

const NOW = Date.parse("2026-01-10T12:00:00+09:00");

test("every page names the digests in the navigation, right after the timeline", async () => {
  const { body: page } = await get(site(memoryStore(), NOW), "/");
  const nav = [...page.matchAll(/<li>\s*<a href="([^"]+)"/gu)].map((m) => m[1]);
  assert.deepEqual(nav.slice(0, 3), ["/", "/d/daily", "/d/weekly"]);
});

test("an issue shows its dated title, lede, sections and links to the entries it covers", async () => {
  const store = memoryStore();
  await store.insertIssue(
    written("2026-01-09", { body: body("Agents everywhere", "A busy day.") }),
  );
  const { status, body: page } = await get(site(store, NOW), "/d/daily/2026-01-09");
  assert.equal(status, 200);
  assert.match(
    page,
    /<div class="edge-title on-gold">\s*<h1>[\s\S]*?icon-newspaper[\s\S]*?<span>Daily brief<\/span><\/h1>\s*<\/div>/u,
  );
  assert.match(page, /<h2 class="issue-title">Daily brief, Jan 9<\/h2>/u);
  assert.match(page, /<p class="issue-lede">A busy day\.<\/p>/u);
  assert.deepEqual(
    [...page.matchAll(/<h3>([^<]+)<\/h3>/gu)].map((m) => m[1]),
    ["Agents", "Models"],
  );
  assert.match(page, /Tool <code>v2<\/code> ships an agent mode\./u);
  assert.match(page, new RegExp(`<a class="issue-ref" href="/e/${ENTRY}">Tool v2 ships</a>`, "u"));
  assert.equal(page.match(/<ul class="issue-refs"/gu)?.length, 1);
  assert.match(page, /<title>Daily brief, Jan 9 · /u);
  assert.match(page, /<meta name="description" content="A busy day\." \/>/u);
  assert.match(
    page,
    /<link rel="canonical" href="https:\/\/news\.example\.org\/d\/daily\/2026-01-09" \/>/u,
  );
  assert.match(page, /<a href="\/d\/daily" aria-current="page"/u);
  assert.match(page, /href="\/d\/daily">Daily brief archive<\/a>/u);
  assert.doesNotMatch(page, /Agents everywhere/u);
});

test("a daily issue is titled by the day its window closes, with no line under the banner", async () => {
  const store = memoryStore();
  await store.insertIssue(written("2026-12-20", { body: body("Opus 5.5 refuses biology code") }));
  const now = Date.parse("2026-12-20T09:00:00+09:00");
  const publishedAt = new Date(Date.parse("2026-12-20T08:00:00+09:00")).toISOString();
  const expected = [
    ["zh-CN", "日报", "12月20日日报"],
    ["ja", "日報", "12月20日の日報"],
    ["en", "Daily brief", "Daily brief, Dec 20"],
  ] as const;
  for (const [locale, name, title] of expected) {
    const { status, body: page } = await get(site(store, now, locale), "/d/daily/2026-12-20");
    assert.equal(status, 200, locale);
    assert.match(
      page,
      new RegExp(
        `<div class="edge-title on-gold">\\s*<h1>[\\s\\S]*?<span>${name}</span></h1>\\s*</div>`,
        "u",
      ),
      locale,
    );
    assert.ok(page.includes(`<h2 class="issue-title">${title}</h2>`), locale);
    assert.ok(
      page.includes(`<title>${title} · ${pack(locale).label("site.name")}</title>`),
      locale,
    );
    assert.ok(page.includes(`<meta property="og:title" content="${title}" />`), locale);
    assert.ok(page.includes(`<meta name="twitter:title" content="${title}" />`), locale);
    assert.ok(
      page.includes(`<meta property="article:published_time" content="${publishedAt}" />`),
      locale,
    );
    assert.doesNotMatch(page, /Opus 5\.5 refuses biology code/u, locale);
  }
});

test("a daily issue written late keeps the day its window closed", async () => {
  const store = memoryStore();
  const writtenAt = Date.parse("2026-12-21T00:05:00+09:00");
  await store.insertIssue(written("2026-12-20", { writtenAt }));
  const handler = site(store, Date.parse("2026-12-21T01:00:00+09:00"), "zh-CN");
  const { body: page } = await get(handler, "/d/daily/2026-12-20");
  assert.ok(page.includes(`<h2 class="issue-title">12月20日日报</h2>`));
  const archive = await get(handler, "/d/daily");
  assert.match(archive.body, /href="\/d\/daily\/2026-12-20"\s*>12月20日日报<\/a/u);
});

test("a daily archive row is the issue's dated title over its sections, with no date column", async () => {
  const store = memoryStore();
  await store.insertIssue(written("2026-12-19", { body: body("Older headline") }));
  await store.insertIssue(written("2026-12-20", { body: body("Newer headline") }));
  const now = Date.parse("2026-12-20T09:00:00+09:00");
  const expected = [
    ["zh-CN", ["12月20日日报", "12月19日日报"]],
    ["ja", ["12月20日の日報", "12月19日の日報"]],
    ["en", ["Daily brief, Dec 20", "Daily brief, Dec 19"]],
  ] as const;
  for (const [locale, titles] of expected) {
    const { body: page } = await get(site(store, now, locale), "/d/daily");
    const rows = [
      ...page.matchAll(/<a class="row-link" href="\/d\/daily\/([^"]+)"\s*>([^<]*)<\/a/gu),
    ];
    assert.deepEqual(
      rows.map((m) => [m[1], m[2]]),
      [
        ["2026-12-20", titles[0]],
        ["2026-12-19", titles[1]],
      ],
      locale,
    );
    assert.equal(page.match(/<p class="row-summary">Agents · Models<\/p>/gu)?.length, 2, locale);
    assert.doesNotMatch(page, /class="row-time"|Older headline|Newer headline/u, locale);
  }
});

// A written weekly issue for the week closing on Monday `period` at 07:30 JST, out at 09:00.
function weekly(
  period: string,
  headline = `Headline ${period}`,
  overrides: Partial<Issue> = {},
): Issue {
  const windowEnd = Date.parse(`${period}T07:30:00+09:00`);
  return written(period, {
    id: `weekly:${period}`,
    digest: "weekly",
    windowStart: windowEnd - 7 * DAY,
    windowEnd,
    publishAt: windowEnd + 90 * 60_000,
    staleAt: windowEnd + DAY,
    body: body(headline, "A busy week."),
    ...overrides,
  });
}

test("a weekly issue is titled by the day it comes out, with no line under the banner", async () => {
  const store = memoryStore();
  await store.insertIssue(weekly("2026-12-21", "Agents everywhere"));
  const now = Date.parse("2026-12-21T10:00:00+09:00");
  const expected = [
    ["zh-CN", "周报", "12月21日周报"],
    ["ja", "週報", "12月21日の週報"],
    ["en", "Weekly report", "Weekly report, Dec 21"],
  ] as const;
  for (const [locale, name, title] of expected) {
    const { status, body: page } = await get(site(store, now, locale), "/d/weekly/2026-12-21");
    assert.equal(status, 200, locale);
    assert.match(
      page,
      new RegExp(
        `<div class="edge-title on-gold">\\s*<h1>[\\s\\S]*?<span>${name}</span></h1>\\s*</div>`,
        "u",
      ),
      locale,
    );
    assert.ok(page.includes(`<h2 class="issue-title">${title}</h2>`), locale);
    assert.ok(
      page.includes(`<title>${title} · ${pack(locale).label("site.name")}</title>`),
      locale,
    );
    assert.ok(page.includes(`<meta property="og:title" content="${title}" />`), locale);
    assert.match(page, /<p class="issue-lede">A busy week\.<\/p>/u, locale);
    assert.doesNotMatch(page, /Agents everywhere/u, locale);
  }
});

test("a weekly issue's title is the day it comes out in the site's time zone", async () => {
  const store = memoryStore();
  await store.insertIssue(weekly("2026-12-21"));
  const now = Date.parse("2026-12-21T10:00:00+09:00");
  const { body: page } = await get(
    site(store, now, "en", "America/New_York"),
    "/d/weekly/2026-12-21",
  );
  assert.ok(page.includes(`<h2 class="issue-title">Weekly report, Dec 20</h2>`));
});

test("a weekly issue written after local midnight is dated by the day it was written", async () => {
  const store = memoryStore();
  const writtenAt = Date.parse("2026-12-22T00:05:00+09:00");
  await store.insertIssue(weekly("2026-12-21", "Late headline", { writtenAt }));
  const now = Date.parse("2026-12-22T01:00:00+09:00");
  const expected = [
    ["zh-CN", "12月22日周报"],
    ["ja", "12月22日の週報"],
    ["en", "Weekly report, Dec 22"],
  ] as const;
  for (const [locale, title] of expected) {
    const handler = site(store, now, locale);
    const { body: page } = await get(handler, "/d/weekly/2026-12-21");
    assert.ok(page.includes(`<h2 class="issue-title">${title}</h2>`), locale);
    assert.ok(
      page.includes(`<title>${title} · ${pack(locale).label("site.name")}</title>`),
      locale,
    );
    assert.ok(page.includes(`<meta property="og:title" content="${title}" />`), locale);
    assert.ok(page.includes(`<meta name="twitter:title" content="${title}" />`), locale);
    assert.ok(
      page.includes(
        `<meta property="article:published_time" content="${new Date(writtenAt).toISOString()}" />`,
      ),
      locale,
    );
    const archive = await get(handler, "/d/weekly");
    assert.match(
      archive.body,
      new RegExp(`href="/d/weekly/2026-12-21"\\s*>${title}</a`, "u"),
      locale,
    );
  }
});

test("a weekly archive row is the issue's dated title over its sections, with no date column", async () => {
  const store = memoryStore();
  await store.insertIssue(weekly("2026-12-14", "Older headline"));
  await store.insertIssue(weekly("2026-12-21", "Newer headline"));
  const now = Date.parse("2026-12-21T10:00:00+09:00");
  const expected = [
    ["zh-CN", ["12月21日周报", "12月14日周报"]],
    ["ja", ["12月21日の週報", "12月14日の週報"]],
    ["en", ["Weekly report, Dec 21", "Weekly report, Dec 14"]],
  ] as const;
  for (const [locale, titles] of expected) {
    const { body: page } = await get(site(store, now, locale), "/d/weekly");
    const rows = [
      ...page.matchAll(/<a class="row-link" href="\/d\/weekly\/([^"]+)"\s*>([^<]*)<\/a/gu),
    ];
    assert.deepEqual(
      rows.map((m) => [m[1], m[2]]),
      [
        ["2026-12-21", titles[0]],
        ["2026-12-14", titles[1]],
      ],
      locale,
    );
    assert.equal(page.match(/<p class="row-summary">Agents · Models<\/p>/gu)?.length, 2, locale);
    assert.doesNotMatch(page, /class="row-time"|Older headline|Newer headline/u, locale);
  }
});

test("an issue not yet out, skipped, failed or unknown is a 404, as is a bad period or digest", async () => {
  const store = memoryStore();
  await store.insertIssue(written("2026-01-09"));
  await store.insertIssue(
    issueRow({ digest: "daily", period: "2026-01-08", state: "skipped", skippedReason: "quiet" }),
  );
  await store.insertIssue(issueRow({ digest: "daily", period: "2026-01-07", state: "failed" }));
  const early = Date.parse("2026-01-09T07:45:00+09:00");
  assert.equal((await get(site(store, early), "/d/daily/2026-01-09")).status, 404);
  for (const path of [
    "/d/daily/2026-01-08",
    "/d/daily/2026-01-07",
    "/d/daily/2026-01-06",
    "/d/daily/2026-13-01",
    "/d/daily/latest",
    "/d/weekly/2026-01-09",
    "/d/monthly",
    "/d/monthly/2026-01-09",
    "/d/daily?before=yesterday",
  ]) {
    assert.equal((await get(site(store, NOW), path)).status, 404, path);
  }
});

test("the archive lists published issues newest first and pages back through older ones", async () => {
  const store = memoryStore();
  for (let day = 1; day <= 22; day += 1) {
    await store.insertIssue(written(`2025-12-${String(day).padStart(2, "0")}`));
  }
  await store.insertIssue(
    issueRow({ digest: "daily", period: "2025-12-23", state: "skipped", skippedReason: "quiet" }),
  );
  const handler = site(store, NOW);
  const first = await get(handler, "/d/daily");
  assert.equal(first.status, 200);
  assert.match(first.body, /<span>Daily brief<\/span><\/h1>/u);
  const shown = links(first.body);
  assert.equal(shown.length, 20);
  assert.equal(shown[0], "2025-12-22");
  assert.equal(shown.at(-1), "2025-12-03");
  assert.match(first.body, /<p class="row-summary">Agents · Models<\/p>/u);
  assert.match(first.body, /href="\/d\/daily\?before=2025-12-03"\s+rel="next"/u);
  const second = await get(handler, "/d/daily?before=2025-12-03");
  assert.deepEqual(links(second.body), ["2025-12-02", "2025-12-01"]);
  assert.doesNotMatch(second.body, /rel="next"/u);
  assert.match(second.body, /href="\/d\/daily">Newest items<\/a>/u);
});

test("an archive with nothing published says so", async () => {
  const { status, body: page } = await get(site(memoryStore(), NOW), "/d/weekly");
  assert.equal(status, 200);
  assert.match(page, /<p class="empty">Nothing has been published yet\.<\/p>/u);
  assert.match(page, /<div class="edge-title on-gold">[\s\S]*?<span>Weekly report<\/span>/u);
  assert.doesNotMatch(page, /page-head/u);
});

test("hostile issue text is escaped", async () => {
  const store = memoryStore();
  const hostile: DigestBody = {
    headline: HOSTILE,
    lede: HOSTILE,
    sections: [
      {
        heading: HOSTILE,
        paragraphs: [{ text: HOSTILE, refs: [{ entry: ENTRY, label: HOSTILE }] }],
      },
    ],
  };
  await store.insertIssue(written("2026-01-09", { body: hostile }));
  const handler = site(store, NOW);
  for (const path of ["/d/daily/2026-01-09", "/d/daily"]) {
    const { body: page } = await get(handler, path);
    assert.doesNotMatch(page, /<script>alert|<img src=x/u, path);
  }
});

test("the digest pages speak the site's locale", async () => {
  const store = memoryStore();
  await store.insertIssue(written("2026-01-09"));
  const handler = site(store, NOW, "zh-CN");
  const issue = await get(handler, "/d/daily/2026-01-09");
  assert.match(issue.body, /<span>日报<\/span><\/h1>/u);
  assert.match(issue.body, /<h2 class="issue-title">1月9日日报<\/h2>/u);
  assert.match(issue.body, />往期日报<\/a>/u);
  assert.match(issue.body, /aria-label="本段涉及的消息"/u);
  const archive = await get(handler, "/d/weekly");
  assert.match(archive.body, /<p class="empty">还没有发布过。<\/p>/u);
  assert.match(archive.body, /<span>周报<\/span><\/h1>/u);
  const ja = await get(site(store, NOW, "ja"), "/d/daily");
  assert.match(ja.body, /<span>日報<\/span><\/h1>/u);
});

test("an archive's banner holds only the digest's name, with no line under it", async () => {
  const store = memoryStore();
  await store.insertIssue(written("2026-01-09"));
  const names = [
    ["zh-CN", "日报", "周报"],
    ["ja", "日報", "週報"],
    ["en", "Daily brief", "Weekly report"],
  ] as const;
  for (const [locale, dailyName, weeklyName] of names) {
    const handler = site(store, NOW, locale);
    for (const [path, name] of [
      ["/d/daily", dailyName],
      ["/d/weekly", weeklyName],
    ] as const) {
      const { body: page } = await get(handler, path);
      assert.match(
        page,
        new RegExp(
          `<div class="edge-title on-gold">\\s*<h1>[\\s\\S]*?<span>${name}</span></h1>\\s*</div>`,
          "u",
        ),
        `${locale} ${path}`,
      );
    }
  }
});

test("a failing digest shows on the status page as writing", async () => {
  const store = memoryStore();
  await store.recordFailure(
    { subject: "daily", stage: "digest" },
    { at: TEST_EPOCH, code: "timeout", message: "m" },
  );
  const { body: page } = await get(site(store, NOW), "/status");
  assert.match(page, /<span class="incident-stage">Writing<\/span>/u);
});
