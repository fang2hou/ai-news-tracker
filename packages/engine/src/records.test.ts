import assert from "node:assert/strict";
import { test } from "node:test";

import { documentSchema } from "./document.ts";
import type { Document } from "./document.ts";
import { routeSchema } from "./output.ts";
import {
  deliverySchema,
  entrySchema,
  iconPathSchema,
  incidentSchema,
  jobSchema,
  originSchema,
  pollScheduleSchema,
  pulseSchema,
  readingSchema,
  slugSchema,
  storedSchema,
  verdictDraftSchema,
  verdictSchema,
} from "./records.ts";
import type { Delivery, Entry, Reading, Verdict } from "./records.ts";

const hash = (char: string): string => char.repeat(64);

const document: Document = {
  headline: "Codex 1.2 ships background tasks",
  summary: "Tasks keep running after the terminal closes.",
  blocks: [
    { kind: "points", items: [{ text: "Tasks survive a closed terminal", label: "new" }] },
    { kind: "discussion", summary: "Mixed", stances: [{ label: "For", text: "Saves time" }] },
  ],
  links: { source: "https://example.com/release" },
};

const entry: Entry = {
  id: hash("a"),
  source: "changelog",
  key: "codex@1.2.0",
  url: "https://example.com/release",
  title: "Codex 1.2.0",
  publishedAt: null,
  tags: ["codex"],
  facts: { version: "1.2.0" },
  origin: { name: "openai/codex", icon: "/assets/icons/openai.png" },
  figure: "1.2.0",
  pulse: null,
  revision: 1,
  readRevision: 0,
  status: "queued",
  outcome: null,
  tier: null,
  readingId: null,
  listedAt: null,
  attempts: 0,
  wakeAt: null,
  firstSeenAt: 1,
  updatedAt: 1,
  version: 1,
  reread: null,
};

const reading: Reading = {
  id: hash("b"),
  entryId: entry.id,
  revision: 1,
  inputHash: hash("c"),
  promptHash: hash("d"),
  model: "some-model",
  document,
  judgment: { relevance: 3 },
  nothingReason: null,
  evidenceRef: hash("e"),
  usage: { inputTokens: 1200, outputTokens: 300 },
  createdAt: 2,
};

const verdict: Verdict = {
  entryId: entry.id,
  seq: 1,
  revision: 1,
  readingId: reading.id,
  rule: { id: "changelog", version: "r1:{}" },
  inputs: { facts: { version: "1.2.0" }, tags: ["codex"], publishedAt: null, judgment: {} },
  outcome: "notify",
  tier: 2,
  reasons: ["relevance.high", "release:major"],
  createdAt: 3,
};

const delivery: Delivery = {
  id: hash("f"),
  entryId: entry.id,
  output: "news",
  route: "changelog>news",
  tier: 2,
  state: "pending",
  skippedReason: null,
  attempts: 0,
  notBefore: null,
  expiresAt: 10,
  dryRun: false,
  providerMessageId: null,
  lastErrorCode: null,
  createdAt: 3,
  updatedAt: 3,
  reread: null,
};

const rejects = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  assert.equal(schema.safeParse(value).success, false);

test("a points item round-trips with and without strong", () => {
  const withStrong: Document = {
    ...document,
    blocks: [
      {
        kind: "points",
        items: [
          { label: "Breaking", text: "Removed a flag.", strong: true },
          { label: "Changed", text: "Renamed a flag.", strong: false },
          { label: "New", text: "Added a flag." },
        ],
      },
    ],
  };
  const parsed = documentSchema.parse(withStrong);
  assert.deepEqual(parsed, withStrong);
  const [block] = parsed.blocks;
  assert.ok(block?.kind === "points");
  assert.equal(Object.hasOwn(block.items[2] ?? {}, "strong"), false);
});

test("a point's mark is exactly one emoji", () => {
  const withMark = (mark: string): unknown => ({
    ...document,
    blocks: [{ kind: "points", items: [{ text: "Adds tasks", label: "New", mark }] }],
  });
  for (const mark of ["✨", "⚠️", "🔄", "🔧", "👩‍💻", "👍🏽"]) {
    assert.ok(documentSchema.safeParse(withMark(mark)).success, mark);
  }
  for (const mark of ["", "A", "✨✨", "⚠️ ", "New", "1", "🇯🇵", "1️⃣"]) {
    rejects(documentSchema, withMark(mark));
  }
  const parsed = documentSchema.parse(document);
  const [block] = parsed.blocks;
  assert.ok(block?.kind === "points");
  assert.equal(Object.hasOwn(block.items[0] ?? {}, "mark"), false);
});

test("valid rows round-trip unchanged", () => {
  assert.deepEqual(documentSchema.parse(document), document);
  assert.deepEqual(entrySchema.parse(entry), entry);
  assert.deepEqual(readingSchema.parse(reading), reading);
  assert.deepEqual(verdictSchema.parse(verdict), verdict);
  assert.deepEqual(deliverySchema.parse(delivery), delivery);
});

test("an entry's tier goes with a notify outcome and nothing else", () => {
  assert.ok(entrySchema.safeParse({ ...entry, outcome: "notify", tier: 3 }).success);
  rejects(entrySchema, { ...entry, outcome: "notify", tier: null });
  rejects(entrySchema, { ...entry, outcome: "timeline", tier: 1 });
  rejects(entrySchema, { ...entry, tier: 4, outcome: "notify" });
});

test("an entry rejects broken identity, links and counters", () => {
  rejects(entrySchema, { ...entry, id: "abc" });
  rejects(entrySchema, { ...entry, source: "Change Log" });
  rejects(entrySchema, { ...entry, url: "javascript:alert(1)" });
  rejects(entrySchema, { ...entry, key: "" });
  rejects(entrySchema, { ...entry, revision: 0 });
  rejects(entrySchema, { ...entry, readRevision: 2 });
  rejects(entrySchema, { ...entry, status: "published" });
  rejects(entrySchema, { ...entry, facts: undefined });
  rejects(entrySchema, { ...entry, publishedAt: 1.5 });
});

test("an entry's presentation fields keep to their bounds", () => {
  const pulse = { values: [0, 12.5, 100], at: 5 };
  assert.deepEqual(entrySchema.parse({ ...entry, pulse }), { ...entry, pulse });
  assert.deepEqual(entrySchema.parse({ ...entry, figure: null }), { ...entry, figure: null });
  rejects(entrySchema, { ...entry, origin: undefined });
  rejects(entrySchema, { ...entry, figure: undefined });
  rejects(entrySchema, { ...entry, pulse: undefined });
  rejects(entrySchema, { ...entry, figure: "" });
  rejects(entrySchema, { ...entry, figure: "1.2.3-nightly.20261201" });
  rejects(entrySchema, { ...entry, figure: " 1.2" });
  assert.ok(entrySchema.safeParse({ ...entry, figure: "x".repeat(16) }).success);
});

test("an origin has a name to show and an icon path on the site, or none", () => {
  assert.ok(originSchema.safeParse({ name: "Hacker News", icon: null }).success);
  assert.ok(originSchema.safeParse({ name: "x".repeat(200), icon: null }).success);
  for (const name of ["", " ", " Claude Code", "Claude Code ", "x".repeat(201)]) {
    rejects(originSchema, { name, icon: null });
  }
  rejects(originSchema, { name: "Extra", icon: null, color: "red" });
  for (const icon of ["/assets/icons/claude.svg", "/a", "/assets/icons/ag-apple-touch-icon.png"]) {
    assert.ok(iconPathSchema.safeParse(icon).success, icon);
  }
  for (const icon of [
    "",
    "/",
    "assets/icons/claude.svg",
    "https://example.com/icon.svg",
    "//example.com/icon.svg",
    "/\\example.com/icon.svg",
    "/assets/../secret",
    "/assets/./icon.svg",
    "/assets/.hidden",
    "/assets//icon.svg",
    "/assets/icon.svg?v=1",
    "/assets/icon.svg#x",
    "/assets/icon one.svg",
    "javascript:alert(1)",
    `/${"a".repeat(200)}`,
  ]) {
    rejects(iconPathSchema, icon);
  }
});

test("a pulse holds 1 to 48 values from 0 to 100", () => {
  const values = Array.from({ length: 48 }, (_, i) => i * 2);
  assert.deepEqual(pulseSchema.parse({ values, at: 1 }), { values, at: 1 });
  rejects(pulseSchema, { values: [], at: 1 });
  rejects(pulseSchema, { values: [...values, 1], at: 1 });
  rejects(pulseSchema, { values: [-1], at: 1 });
  rejects(pulseSchema, { values: [100.5], at: 1 });
  rejects(pulseSchema, { values: [Number.NaN], at: 1 });
  rejects(pulseSchema, { values: [1], at: -1 });
  rejects(pulseSchema, { values: [1], at: 1, extra: true });
});

test("a reading has a document or a reason, never both or neither", () => {
  const nothing = { ...reading, document: null, judgment: null, nothingReason: "deleted upstream" };
  assert.deepEqual(readingSchema.parse(nothing), nothing);
  rejects(readingSchema, { ...reading, document: null });
  rejects(readingSchema, { ...reading, nothingReason: "but there is a document" });
});

test("a verdict needs a tier exactly when it notifies", () => {
  rejects(verdictSchema, { ...verdict, tier: null });
  rejects(verdictSchema, { ...verdict, outcome: "timeline" });
  assert.ok(verdictSchema.safeParse({ ...verdict, outcome: "discard", tier: null }).success);
  rejects(verdictSchema, { ...verdict, reasons: ["Not a code"] });
  rejects(verdictSchema, { ...verdict, seq: 0 });
});

test("a verdict draft is checked the same way", () => {
  assert.ok(verdictDraftSchema.safeParse({ outcome: "timeline", reasons: [] }).success);
  assert.ok(verdictDraftSchema.safeParse({ outcome: "notify", tier: 1, reasons: ["a"] }).success);
  rejects(verdictDraftSchema, { outcome: "notify", reasons: [] });
  rejects(verdictDraftSchema, { outcome: "publish", reasons: [] });
});

test("a delivery carries a skip reason exactly when skipped", () => {
  const skipped = { ...delivery, state: "skipped", skippedReason: "below_min_tier" };
  assert.ok(deliverySchema.safeParse(skipped).success);
  rejects(deliverySchema, { ...delivery, state: "skipped" });
  rejects(deliverySchema, { ...delivery, skippedReason: "below_min_tier" });
  rejects(deliverySchema, { ...delivery, state: "queued" });
});

test("a re-read request names a model target or none, and one of three delivery modes", () => {
  const request = {
    model: "commandcode/deepseek/deepseek-v4.1-flash",
    delivery: "send",
    requestedAt: 5,
    revision: 2,
  };
  assert.ok(entrySchema.safeParse({ ...entry, revision: 2, reread: request }).success);
  assert.ok(
    entrySchema.safeParse({ ...entry, revision: 2, reread: { ...request, model: null } }).success,
  );
  rejects(entrySchema, { ...entry, reread: { ...request, delivery: "always" } });
  rejects(entrySchema, { ...entry, reread: { ...request, model: "glm" } });
  rejects(entrySchema, { ...entry, reread: { ...request, model: "commandcode/a b" } });
  rejects(entrySchema, { ...entry, reread: { ...request, extra: true } });
  rejects(entrySchema, { ...entry, reread: { ...request, revision: 0 } });
});

test("a delivery's re-read names its reading, mode and whether it is marked as an update", () => {
  const reread = { readingId: hash("b"), mode: "send", updated: true };
  assert.ok(deliverySchema.safeParse({ ...delivery, reread }).success);
  assert.ok(
    deliverySchema.safeParse({ ...delivery, reread: { ...reread, updated: false } }).success,
  );
  rejects(deliverySchema, { ...delivery, reread: { ...reread, mode: "skip" } });
  rejects(deliverySchema, { ...delivery, reread: { ...reread, updated: null } });
  rejects(deliverySchema, { ...delivery, reread: { ...reread, update: "edit" } });
  rejects(deliverySchema, { ...delivery, reread: { ...reread, readingId: "short" } });
});

test("a document keeps to the closed block vocabulary and to http links", () => {
  rejects(documentSchema, { ...document, blocks: [{ kind: "table", rows: [] }] });
  rejects(documentSchema, { ...document, blocks: [{ kind: "points", items: [] }] });
  rejects(documentSchema, {
    ...document,
    blocks: [{ kind: "points", items: [{ text: "x", strong: "yes" }] }],
  });
  rejects(documentSchema, { ...document, links: { source: "ftp://example.com/x" } });
  rejects(documentSchema, { ...document, links: {} });
  rejects(documentSchema, { ...document, headline: "" });
  rejects(documentSchema, { ...document, attribution: undefined });
});

test("jobs are one of the three kinds", () => {
  assert.ok(jobSchema.safeParse({ kind: "poll", source: "hn" }).success);
  assert.ok(jobSchema.safeParse({ kind: "read", entry: hash("a") }).success);
  assert.ok(jobSchema.safeParse({ kind: "deliver", route: "hn>news" }).success);
  rejects(jobSchema, { kind: "read", entry: "not-a-hash" });
  rejects(jobSchema, { kind: "poll" });
  rejects(jobSchema, { kind: "sweep" });
});

test("source state, schedule and incident rows", () => {
  assert.ok(storedSchema.safeParse({ key: "", value: [1, { a: null }], version: 1 }).success);
  rejects(storedSchema, { key: "k", value: 1, version: 0 });
  assert.ok(
    pollScheduleSchema.safeParse({
      source: "hn",
      nextPollAt: 5,
      claimedUntil: null,
      lastPolledAt: null,
      consecutiveFailures: 0,
    }).success,
  );
  const incident = {
    subject: "hn",
    stage: "poll",
    openedAt: 1,
    lastFailedAt: 2,
    failures: 2,
    lastErrorCode: "timeout",
    lastMessage: "upstream timed out",
    announcedAt: null,
  };
  assert.ok(incidentSchema.safeParse(incident).success);
  assert.ok(incidentSchema.safeParse({ ...incident, announcedAt: 3 }).success);
  rejects(incidentSchema, { ...incident, stage: "tick" });
  rejects(incidentSchema, { ...incident, failures: 0 });
  rejects(incidentSchema, { ...incident, announcedAt: undefined });
  rejects(incidentSchema, { ...incident, subject: "News" });
});

test("slugs are lowercase words joined by hyphens", () => {
  for (const ok of ["hn", "source-2", "a"]) assert.ok(slugSchema.safeParse(ok).success);
  for (const bad of ["", "HN", "2fast", "a_b", "a>b", "a".repeat(65)]) rejects(slugSchema, bad);
});

test("routes", () => {
  const route = { from: "hn", to: "news", minTier: 2, expiresAfterHours: 6 };
  assert.deepEqual(routeSchema.parse(route), route);
  const full = { ...route, tags: ["ai"], paceMinutes: 10, dryRun: true };
  assert.deepEqual(routeSchema.parse(full), full);
  rejects(routeSchema, { ...route, minTier: 0 });
  rejects(routeSchema, { ...route, tags: [] });
  rejects(routeSchema, { ...route, expiresAfterHours: 0 });
  rejects(routeSchema, { from: "hn", to: "news", minTier: 2 });
});
