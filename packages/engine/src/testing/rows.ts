import { createHash } from "node:crypto";

import type { Document } from "../document.ts";
import type { Delivery, Entry, Reading, Verdict } from "../records.ts";

// 2026-01-01T00:00:00Z. Builders use it so that fixtures never depend on the real time.
export const TEST_EPOCH = 1_767_225_600_000;

// A valid 64-hex id derived from a label, for rows that need an id but not a real derivation.
export function fakeHash(label: string): string {
  return createHash("sha256").update(label).digest("hex");
}

export function documentRow(overrides: Partial<Document> = {}): Document {
  return {
    headline: "A headline",
    summary: "A summary.",
    blocks: [{ kind: "points", items: [{ text: "One point" }] }],
    links: { source: "https://example.com/source" },
    ...overrides,
  };
}

/** An entry; `id` follows `source` and `key` unless it is given. */
export function entryRow(overrides: Partial<Entry> = {}): Entry {
  const source = overrides.source ?? "alpha";
  const key = overrides.key ?? "k1";
  return {
    source,
    key,
    url: `https://example.com/${encodeURIComponent(key)}`,
    title: `Entry ${key}`,
    publishedAt: null,
    tags: [],
    facts: {},
    origin: { name: `Origin ${source}`, icon: null },
    figure: null,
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
    firstSeenAt: TEST_EPOCH,
    updatedAt: TEST_EPOCH,
    version: 1,
    ...overrides,
    id: overrides.id ?? fakeHash(`entry:${source}:${key}`),
  };
}

/** A reading with a document; pass `document: null` and a `nothingReason` for the other kind. */
export function readingRow(overrides: Partial<Reading> = {}): Reading {
  const entryId = overrides.entryId ?? fakeHash("entry:alpha:k1");
  const revision = overrides.revision ?? 1;
  return {
    entryId,
    revision,
    inputHash: fakeHash("input"),
    promptHash: fakeHash("prompt"),
    model: "test-model",
    document: documentRow(),
    judgment: { relevance: 2 },
    nothingReason: null,
    evidenceRef: null,
    usage: { inputTokens: 10, outputTokens: 5 },
    createdAt: TEST_EPOCH,
    ...overrides,
    id: overrides.id ?? fakeHash(`reading:${entryId}:${revision}`),
  };
}

export function verdictRow(overrides: Partial<Omit<Verdict, "seq">> = {}): Omit<Verdict, "seq"> {
  return {
    entryId: fakeHash("entry:alpha:k1"),
    revision: 1,
    readingId: fakeHash("reading"),
    rule: { id: "alpha", version: "r1" },
    inputs: { facts: {}, tags: [], publishedAt: null, judgment: { relevance: 2 } },
    outcome: "timeline",
    tier: null,
    reasons: ["relevance.low"],
    createdAt: TEST_EPOCH,
    ...overrides,
  };
}

/** A delivery; `id` follows `entryId` and `output`, and `skippedReason` follows `state`. */
export function deliveryRow(overrides: Partial<Delivery> = {}): Delivery {
  const entryId = overrides.entryId ?? fakeHash("entry:alpha:k1");
  const output = overrides.output ?? "news";
  const state = overrides.state ?? "pending";
  return {
    entryId,
    output,
    route: `alpha>${output}`,
    tier: 2,
    state,
    skippedReason: state === "skipped" ? "tier.below" : null,
    attempts: 0,
    notBefore: null,
    expiresAt: TEST_EPOCH + 6 * 3_600_000,
    dryRun: false,
    providerMessageId: null,
    lastErrorCode: null,
    createdAt: TEST_EPOCH,
    updatedAt: TEST_EPOCH,
    ...overrides,
    id: overrides.id ?? fakeHash(`delivery:${entryId}:${output}`),
  };
}
