import assert from "node:assert/strict";
import { test } from "node:test";

import { PROMOTE_RULE, routeId } from "@tracker/engine";
import type { Delivery, EngineStore, Source, Tier, Verdict } from "@tracker/engine";
import { manualClock, memoryStore } from "@tracker/engine/memory";
import {
  deliveryRow,
  documentRow,
  entryRow,
  fakeHash,
  readingRow,
  verdictRow,
} from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import { pack } from "@tracker/locale";

import { notificationState } from "./pages/entry.ts";
import { createSite } from "./site.ts";
import type { SiteOptions } from "./site.ts";

const ORIGIN = "https://news.example.org";
const MINUTE = 60_000;
const HOSTILE = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;

// 2026-01-02 12:00 and 23:30 in Tokyo.
const NOON = Date.UTC(2026, 0, 2, 3, 0);
const NIGHT = Date.UTC(2026, 0, 2, 14, 30);

const NEWS = routeId({ from: "alpha", to: "news" });
const OPS = routeId({ from: "alpha", to: "ops" });

function source(explain?: Source<unknown, unknown>["explain"]): Source<unknown, unknown> {
  return {
    id: "alpha",
    pollEveryMinutes: 5,
    facts: { parse: (value: unknown) => value } as never,
    judgment: { parse: (value: unknown) => value } as never,
    rule: { id: "alpha.rule", version: "1" },
    title: { en: "Alpha", ja: "Alpha", "zh-CN": "Alpha" },
    read: () => Promise.reject(new AppError("internal", "not read here")),
    decide: () => ({ outcome: "timeline", reasons: [] }),
    ...(explain === undefined ? {} : { explain }),
  };
}

// The rows a source would write: each reason as its own row, under the verdict's tier.
const echo: NonNullable<Source<unknown, unknown>["explain"]> = ({ verdict }) =>
  verdict.reasons.map((reason) => ({ label: `Reason ${String(verdict.tier)}`, value: reason }));

const withCode: NonNullable<Source<unknown, unknown>["explain"]> = ({ verdict }) => [
  ...verdict.reasons.map(() => ({ label: "Why", value: "Uses `a --b` and `<i>x</i>`" })),
  { label: "Fit", value: "Run `x & y`", meter: { value: 2, max: 3 } },
];

interface Seed {
  readonly tier: Tier | null;
  readonly verdicts?: readonly Partial<Omit<Verdict, "seq">>[];
  readonly deliveries?: readonly Partial<Delivery>[];
}

async function seed(store: EngineStore, item: Seed): Promise<string> {
  const readingId = fakeHash("reading:e");
  const entry = entryRow({
    key: "e",
    status: "listed",
    outcome: item.tier === null ? "timeline" : "notify",
    tier: item.tier,
    readRevision: 1,
    readingId,
    listedAt: NOON - 60 * MINUTE,
    publishedAt: NOON - 80 * MINUTE,
    origin: { name: "Tool", icon: null },
    figure: "2.4.0",
  });
  await store.insertEntry(entry);
  await store.putReading(readingRow({ id: readingId, entryId: entry.id, document: documentRow() }));
  for (const verdict of item.verdicts ?? []) {
    await store.appendVerdict(verdictRow({ entryId: entry.id, readingId, ...verdict }));
  }
  for (const [index, delivery] of (item.deliveries ?? []).entries()) {
    await store.insertDelivery(
      deliveryRow({
        entryId: entry.id,
        output: index === 0 ? "news" : "ops",
        route: index === 0 ? NEWS : OPS,
        ...delivery,
      }),
    );
  }
  return entry.id;
}

function site(store: EngineStore, now: number, overrides: Partial<SiteOptions> = {}) {
  return createSite({
    store,
    locale: pack("en"),
    siteOrigin: ORIGIN,
    clock: manualClock(now),
    timeZone: "Asia/Tokyo",
    sources: [source(echo)],
    ...overrides,
  });
}

async function why(
  store: EngineStore,
  id: string,
  now = NOON,
  overrides: Partial<SiteOptions> = {},
) {
  const response = await site(store, now, overrides)(new Request(`${ORIGIN}/e/${id}`));
  const body = (await response.text()).replaceAll(/\s+/gu, " ");
  const panel = /<details class="why" open>[^]*?<\/details>/u.exec(body)?.[0] ?? "";
  const rows = [
    ...panel.matchAll(/<dt>([^<]*)<\/dt> <dd>(?:<svg[^]*?<\/svg>)?<span>([^]*?)<\/span><\/dd>/gu),
  ].map((match) => `${match[1] ?? ""}: ${(match[2] ?? "").replaceAll(/<[^>]+>/gu, "")}`);
  return { status: response.status, body, rows };
}

test("the reasons panel shows the tier, the source's rows, and a sent notification with its time", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 3,
    verdicts: [{ outcome: "notify", tier: 3, reasons: ["release.fresh", "impact.3"] }],
    deliveries: [{ state: "sent", tier: 3, updatedAt: NOON - 58 * MINUTE }],
  });
  const { status, rows, body } = await why(store, id);
  assert.equal(status, 200);
  assert.deepEqual(rows, [
    "Importance: Must read",
    "Reason 3: release.fresh",
    "Reason 3: impact.3",
    "Notification: Sent",
    "Sent at: 11:02",
  ]);
  assert.match(body, /<h2 id="why-title">Why this was selected<\/h2>/u);
  assert.match(body, /<a href="\/" aria-current="page" >Timeline<\/a/u);
  assert.match(body, /<dd><svg class="icon icon-bell"/u);
  assert.match(body, /<span class="edge-figure latin">2\.4\.0<\/span>/u);
});

test("a source's row text sets its code spans as code, in a meter row too", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 2,
    verdicts: [{ outcome: "notify", tier: 2, reasons: ["fresh"] }],
  });
  const { body } = await why(store, id, NOON, { sources: [source(withCode)] });
  assert.match(
    body,
    /<span>Uses <code>a --b<\/code> and <code>&lt;i&gt;x&lt;\/i&gt;<\/code><\/span>/u,
  );
  assert.match(body, /<span class="visually-hidden">Run <code>x &amp; y<\/code><\/span>/u);
  assert.doesNotMatch(body, /<i>x/u);
});

test("the rows come from the latest verdict that placed the entry, not from the last one", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 2,
    verdicts: [
      { outcome: "notify", tier: 1, reasons: ["first"] },
      { outcome: "notify", tier: 2, reasons: ["placing"] },
      { outcome: "timeline", tier: null, reasons: ["later.reading"] },
    ],
  });
  const { rows } = await why(store, id);
  assert.deepEqual(rows.slice(0, 2), ["Importance: Important", "Reason 2: placing"]);
  assert.ok(!rows.some((row) => row.includes("later.reading") || row.includes("first")));
});

test("a promoted entry shows the source's own rows for its latest verdict and who promoted it", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 2,
    verdicts: [
      {
        rule: { id: "alpha.rule", version: "1" },
        outcome: "discard",
        tier: null,
        reasons: ["below.bar"],
      },
      {
        rule: PROMOTE_RULE,
        outcome: "notify",
        tier: 2,
        reasons: ["promoted"],
        inputs: { by: { id: "id-owner-0001", name: "Sato" } },
      },
    ],
    deliveries: [{ state: "pending", tier: 2 }],
  });
  const { rows, body } = await why(store, id);
  assert.deepEqual(rows, [
    "Importance: Important",
    "Reason null: below.bar",
    "Approved by: Sato",
    "Notification: Waiting",
  ]);
  assert.ok(!body.includes("id-owner-0001"));
  const ja = await why(store, id, NOON, { locale: pack("ja") });
  assert.ok(ja.rows.includes("配信を決めた人: Sato"));
});

test("each notification state reads in the locale's words, with its time where it has one", async () => {
  const cases: readonly [string, Seed, number, readonly string[]][] = [
    ["waiting", { tier: 2, deliveries: [{ state: "pending" }] }, NOON, ["Notification: Waiting"]],
    [
      "waiting at night",
      { tier: 2, deliveries: [{ state: "pending" }] },
      NIGHT,
      ["Notification: Waiting"],
    ],
    ["sending", { tier: 2, deliveries: [{ state: "sending" }] }, NOON, ["Notification: Waiting"]],
    [
      "below the floor",
      { tier: 1, deliveries: [{ state: "skipped", skippedReason: "below_tier" }] },
      NOON,
      ["Notification: Below the bar"],
    ],
    [
      "a dry run",
      { tier: 2, deliveries: [{ state: "sent", dryRun: true }] },
      NOON,
      ["Notification: Dry run, not sent"],
    ],
    ["none", { tier: null }, NOON, ["Notification: None"]],
    ["expired", { tier: 2, deliveries: [{ state: "expired" }] }, NOON, ["Notification: None"]],
    ["failed", { tier: 2, deliveries: [{ state: "failed" }] }, NOON, ["Notification: None"]],
    ["unknown", { tier: 2, deliveries: [{ state: "unknown" }] }, NOON, ["Notification: None"]],
    [
      "the most advanced of two routes",
      {
        tier: 2,
        deliveries: [
          { state: "skipped", skippedReason: "below_tier" },
          { state: "sent", updatedAt: NOON - 30 * MINUTE },
        ],
      },
      NOON,
      ["Notification: Sent", "Sent at: 11:30"],
    ],
  ];
  for (const [name, item, now, expected] of cases) {
    const store = memoryStore();
    const id = await seed(store, item);
    const { rows } = await why(store, id, now);
    assert.deepEqual(
      rows.slice(rows.findIndex((row) => row.startsWith("Notification"))),
      expected,
      name,
    );
  }
});

test("a pending delivery is waiting whatever its route, and no delivery is none", () => {
  const pending = deliveryRow({ state: "pending", route: "gone>news" });
  assert.deepEqual(notificationState([pending]), { state: "waiting", at: null });
  assert.deepEqual(notificationState([]), { state: "none", at: null });
});

test("the notification words come from each locale", async () => {
  const store = memoryStore();
  const id = await seed(store, { tier: 1, deliveries: [{ state: "pending" }] });
  for (const [locale, words] of [
    ["ja", ["この記事が選ばれた理由", "重要度", "注目", "通知", "送信待ち", "公開", "原文を読む"]],
    ["zh-CN", ["为什么选了这篇", "重要程度", "关注", "推送", "待推送", "发布", "阅读原文"]],
  ] as const) {
    const { body } = await why(store, id, NIGHT, { locale: pack(locale) });
    for (const word of words) assert.ok(body.includes(word), `${locale}: ${word}`);
  }
});

test("hostile explain rows, origins and figures are escaped", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 2,
    verdicts: [{ outcome: "notify", tier: 2, reasons: ["x"] }],
  });
  const { body } = await why(store, id, NOON, {
    sources: [source(() => [{ label: HOSTILE, value: HOSTILE }])],
  });
  assert.doesNotMatch(body, /<script(?! src="\/assets\/site\.)|<img src=x/u);
  assert.match(body, /<dt>&quot;&gt;&lt;script&gt;/u);
});

test("an entry page without an explain still renders its reasons", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 2,
    verdicts: [{ outcome: "notify", tier: 2, reasons: ["x"] }],
    deliveries: [{ state: "pending" }],
  });
  const { status, rows } = await why(store, id, NIGHT, { sources: [source()] });
  assert.equal(status, 200);
  assert.deepEqual(rows, ["Importance: Important", "Notification: Waiting"]);
});

test("a row with a meter shows lit segments, keeps its text for assistive technology, and falls back to text when unusable", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    tier: 3,
    verdicts: [{ outcome: "notify", tier: 3, reasons: ["x"] }],
  });
  const { body } = await why(store, id, NOON, {
    sources: [
      source(() => [
        { label: "Impact", value: "2 / 3", meter: { value: 2, max: 3 } },
        { label: "Odd", value: "1.5 / 3", meter: { value: 1.5, max: 3 } },
      ]),
    ],
  });
  assert.match(
    body,
    /<dt>Impact<\/dt> <dd> <span class="meter" aria-hidden="true"><i class="on"><\/i><i class="on"><\/i><i><\/i><\/span ><span class="visually-hidden">2 \/ 3<\/span> <\/dd>/u,
  );
  assert.match(body, /<dt>Odd<\/dt> <dd><span>1\.5 \/ 3<\/span><\/dd>/u);
  assert.equal(body.match(/class="meter"/gu)?.length, 1);
});

test("an entry whose re-read posts marked, or failed to, still counts as sent", () => {
  const reread = { readingId: "b".repeat(64), mode: "send", updated: true } as const;
  for (const state of ["expired", "failed", "unknown", "pending", "sending"] as const) {
    const row = deliveryRow({ state, reread, updatedAt: NOON });
    assert.deepEqual(notificationState([row]), { state: "sent", at: null }, state);
  }
  const dry = deliveryRow({ state: "sent", dryRun: true, reread });
  assert.deepEqual(notificationState([dry]), { state: "sent", at: null });
  const live = deliveryRow({ state: "sent", reread, updatedAt: NOON });
  assert.deepEqual(notificationState([live]), { state: "sent", at: NOON });
  const first = deliveryRow({ state: "expired", reread: { ...reread, updated: false } });
  assert.deepEqual(notificationState([first]), { state: "none", at: null });
});
