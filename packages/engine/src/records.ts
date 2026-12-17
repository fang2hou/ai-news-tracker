import type { Json } from "@tracker/kernel";
import { z } from "zod";

import { documentSchema } from "./document.ts";
import type { Document } from "./document.ts";

// 3 is the most important tier: a route sends an entry whose tier is at least its `minTier`.
export type Tier = 1 | 2 | 3;
export type Outcome = "discard" | "timeline" | "notify";
export type EntryStatus = "queued" | "reading" | "listed" | "discarded" | "failed";

/** Who is asking, as the platform knows them. */
export interface Identity {
  // Stable for one person on one platform. Never shown to readers.
  readonly id: string;
  // The name readers may see.
  readonly name: string;
}

/** Where an entry came from, as a reader sees it beside the entry. */
export interface Origin {
  // Shown beside the icon: "Hacker News", "openai/codex", "Claude Code".
  readonly name: string;
  // A site-relative path of an icon the deployment serves, or null for the generic tile.
  readonly icon: string | null;
}

/** How attention to an entry moved: display only, never read by a rule. */
export interface Pulse {
  // From 0 to 100, oldest first, at most `MAX_PULSE_POINTS`.
  readonly values: readonly number[];
  // When the newest value was observed.
  readonly at: number;
}

export const MAX_PULSE_POINTS = 48;
export const MAX_FIGURE_LENGTH = 16;

export interface EntrySeed<Facts> {
  readonly key: string;
  readonly url: string;
  readonly title: string;
  readonly publishedAt: number | null;
  readonly tags: readonly string[];
  readonly facts: Facts;
  readonly origin: Origin;
  // A short figure for the entry, such as a release's version.
  readonly figure: string | null;
}

/**
 * How an operator's re-read delivers its result. `auto` delivers as a read does: when the verdict
 * notifies and the route's deadline has not passed. `send` also delivers after the deadline.
 * `skip` plans no delivery.
 */
export type RereadDelivery = "auto" | "send" | "skip";

/** An operator's request to read an entry again and let the new result replace the old one. */
export interface RereadRequest {
  // The one model target to use, by its name in the deployment's chain, or null for the chain.
  readonly model: string | null;
  readonly delivery: RereadDelivery;
  readonly requestedAt: number;
  // The revision the request applies to. It is pending while `readRevision` is below it; the
  // read that consumes it records the revision it read here.
  readonly revision: number;
}

export interface Entry<Facts = Json> extends EntrySeed<Facts> {
  // Set by `PollContext.entries.pulse` alone, outside revisions.
  readonly pulse: Pulse | null;
  readonly id: string;
  readonly source: string;
  readonly revision: number;
  readonly readRevision: number;
  readonly status: EntryStatus;
  readonly outcome: Outcome | null;
  readonly tier: Tier | null;
  readonly readingId: string | null;
  readonly listedAt: number | null;
  readonly attempts: number;
  readonly wakeAt: number | null;
  readonly firstSeenAt: number;
  readonly updatedAt: number;
  readonly version: number;
  // The operator's latest re-read request, pending or consumed, or null.
  readonly reread: RereadRequest | null;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface Reading<Judgment = Json> {
  readonly id: string;
  readonly entryId: string;
  readonly revision: number;
  readonly inputHash: string;
  readonly promptHash: string;
  readonly model: string;
  readonly document: Document | null;
  readonly judgment: Judgment | null;
  readonly nothingReason: string | null;
  readonly evidenceRef: string | null;
  readonly usage: Usage | null;
  readonly createdAt: number;
}

export interface RuleRef {
  readonly id: string;
  readonly version: string;
}

export interface Verdict {
  readonly entryId: string;
  readonly seq: number;
  readonly revision: number;
  readonly readingId: string;
  readonly rule: RuleRef;
  readonly inputs: Json;
  readonly outcome: Outcome;
  readonly tier: Tier | null;
  readonly reasons: readonly string[];
  readonly createdAt: number;
}

export type VerdictDraft =
  | { readonly outcome: "discard" | "timeline"; readonly reasons: readonly string[] }
  | { readonly outcome: "notify"; readonly tier: Tier; readonly reasons: readonly string[] };

export type DeliveryState =
  | "pending"
  | "sending"
  | "sent"
  | "failed"
  | "unknown"
  | "expired"
  | "skipped";

/** A delivery planned by an operator's re-read. */
export interface DeliveryReread {
  // The reading the plan was made for: planning again for the same reading changes nothing.
  readonly readingId: string;
  // `send` delivers even after the route's deadline.
  readonly mode: "auto" | "send";
  // A new post marked as an update, because an earlier message of this delivery may have reached
  // readers; false for a first post.
  readonly updated: boolean;
}

export interface Delivery {
  readonly id: string;
  readonly entryId: string;
  // The output's key in the deployment (`Route.to`), not `Output.id`: two outputs of one kind
  // are two destinations.
  readonly output: string;
  // A route id.
  readonly route: string;
  readonly tier: Tier;
  readonly state: DeliveryState;
  readonly skippedReason: string | null;
  readonly attempts: number;
  readonly notBefore: number | null;
  readonly expiresAt: number;
  readonly dryRun: boolean;
  readonly providerMessageId: string | null;
  readonly lastErrorCode: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly reread: DeliveryReread | null;
}

export type Job =
  | { readonly kind: "poll"; readonly source: string }
  | { readonly kind: "read"; readonly entry: string }
  | { readonly kind: "deliver"; readonly route: string }
  // Writes or sends one digest's issue for one period, whichever it is due for.
  | { readonly kind: "digest"; readonly digest: string; readonly period: string };

export interface Stored {
  readonly key: string;
  readonly value: Json;
  readonly version: number;
}

export interface PollSchedule {
  readonly source: string;
  readonly nextPollAt: number;
  readonly claimedUntil: number | null;
  readonly lastPolledAt: number | null;
  readonly consecutiveFailures: number;
}

export type Stage = Job["kind"];

// What is broken: the source a poll or a read failed for, the digest whose issue could not be
// written, or the output a delivery or an issue failed to reach. A deliver incident is the
// output's, so every route to it shares one and a healthy output cannot clear a broken one's.
export interface IncidentKey {
  readonly subject: string;
  readonly stage: Stage;
}

export interface Incident extends IncidentKey {
  readonly openedAt: number;
  readonly lastFailedAt: number;
  readonly failures: number;
  readonly lastErrorCode: string;
  readonly lastMessage: string;
  // When the maintainer was told about it, or null until then.
  readonly announcedAt: number | null;
}

const text = z.string().min(1);
const epochMs = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const ordinal = z.number().int().positive();

// Source ids and output keys. The same shape keeps them safe in URLs, keys and route ids.
export const slugSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9-]*$/u);
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/u);
export const reasonSchema = z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/u);

// A path on the reader site's own origin made only of plain segments, none starting with a dot:
// no scheme, no host (`//host`), no `.` or `..`, no backslash, query or fragment.
export const iconPathSchema = z
  .string()
  .max(200)
  .regex(/^(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)+$/u);

// Shown as it is: no leading or trailing space, rather than trimmed, so a row round-trips.
const shown = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^\S(?:.*\S)?$/su);

export const originSchema = z.strictObject({
  name: shown(200),
  icon: iconPathSchema.nullable(),
}) satisfies z.ZodType<Origin>;

export const figureSchema = shown(MAX_FIGURE_LENGTH);

// What a platform says about who is asking. The id may be an address and is never shown; the name
// is.
export const identitySchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(320)
    .regex(/^\S(?:.*\S)?$/su),
  name: shown(100),
}) satisfies z.ZodType<Identity>;

export const pulseSchema = z.strictObject({
  values: z.array(z.number().min(0).max(100)).min(1).max(MAX_PULSE_POINTS),
  at: epochMs,
}) satisfies z.ZodType<Pulse>;

export const tierSchema = z.literal([1, 2, 3]);
export const outcomeSchema = z.enum(["discard", "timeline", "notify"]);
export const entryStatusSchema = z.enum(["queued", "reading", "listed", "discarded", "failed"]);
export const deliveryStateSchema = z.enum([
  "pending",
  "sending",
  "sent",
  "failed",
  "unknown",
  "expired",
  "skipped",
]);
export const stageSchema = z.enum(["poll", "read", "deliver", "digest"]);

export const rereadDeliverySchema = z.enum(["auto", "send", "skip"]);

// A target's name is `provider/model`, as the model client reports it.
export const modelTargetSchema = z
  .string()
  .max(200)
  .regex(/^[a-z0-9][a-z0-9-]*\/\S+$/u);

export const rereadRequestSchema = z.strictObject({
  model: modelTargetSchema.nullable(),
  delivery: rereadDeliverySchema,
  requestedAt: epochMs,
  revision: ordinal,
}) satisfies z.ZodType<RereadRequest>;

export const deliveryRereadSchema = z.strictObject({
  readingId: hashSchema,
  mode: z.enum(["auto", "send"]),
  updated: z.boolean(),
}) satisfies z.ZodType<DeliveryReread>;

const tierMatchesOutcome = (row: { outcome: Outcome | null; tier: Tier | null }): boolean =>
  (row.outcome === "notify") === (row.tier !== null);
const tierRule = { error: "tier is set exactly when the outcome is notify", path: ["tier"] };

export const entrySchema = z
  .object({
    id: hashSchema,
    source: slugSchema,
    key: text,
    url: z.httpUrl(),
    title: text,
    publishedAt: epochMs.nullable(),
    tags: z.array(text),
    facts: z.json(),
    origin: originSchema,
    figure: figureSchema.nullable(),
    pulse: pulseSchema.nullable(),
    revision: ordinal,
    readRevision: count,
    status: entryStatusSchema,
    outcome: outcomeSchema.nullable(),
    tier: tierSchema.nullable(),
    readingId: hashSchema.nullable(),
    listedAt: epochMs.nullable(),
    attempts: count,
    wakeAt: epochMs.nullable(),
    firstSeenAt: epochMs,
    updatedAt: epochMs,
    version: ordinal,
    reread: rereadRequestSchema.nullable(),
  })
  .refine(tierMatchesOutcome, tierRule)
  .refine((entry) => entry.readRevision <= entry.revision, {
    error: "readRevision cannot be ahead of revision",
    path: ["readRevision"],
  }) satisfies z.ZodType<Entry>;

export const usageSchema = z.object({
  inputTokens: count,
  outputTokens: count,
}) satisfies z.ZodType<Usage>;

export const readingSchema = z
  .object({
    id: hashSchema,
    entryId: hashSchema,
    revision: ordinal,
    inputHash: hashSchema,
    promptHash: hashSchema,
    model: text,
    document: documentSchema.nullable(),
    judgment: z.json(),
    nothingReason: text.nullable(),
    evidenceRef: text.nullable(),
    usage: usageSchema.nullable(),
    createdAt: epochMs,
  })
  .refine((reading) => (reading.document === null) === (reading.nothingReason !== null), {
    error: "a reading has either a document or a nothingReason",
    path: ["nothingReason"],
  }) satisfies z.ZodType<Reading>;

export const ruleRefSchema = z.object({ id: text, version: text }) satisfies z.ZodType<RuleRef>;

export const verdictSchema = z
  .object({
    entryId: hashSchema,
    seq: ordinal,
    revision: ordinal,
    readingId: hashSchema,
    rule: ruleRefSchema,
    inputs: z.json(),
    outcome: outcomeSchema,
    tier: tierSchema.nullable(),
    reasons: z.array(reasonSchema),
    createdAt: epochMs,
  })
  .refine(tierMatchesOutcome, tierRule) satisfies z.ZodType<Verdict>;

export const verdictDraftSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.enum(["discard", "timeline"]), reasons: z.array(reasonSchema) }),
  z.object({ outcome: z.literal("notify"), tier: tierSchema, reasons: z.array(reasonSchema) }),
]) satisfies z.ZodType<VerdictDraft>;

export const deliverySchema = z
  .object({
    id: hashSchema,
    entryId: hashSchema,
    output: slugSchema,
    route: text,
    tier: tierSchema,
    state: deliveryStateSchema,
    skippedReason: reasonSchema.nullable(),
    attempts: count,
    notBefore: epochMs.nullable(),
    expiresAt: epochMs,
    dryRun: z.boolean(),
    providerMessageId: text.nullable(),
    lastErrorCode: text.nullable(),
    createdAt: epochMs,
    updatedAt: epochMs,
    reread: deliveryRereadSchema.nullable(),
  })
  .refine((delivery) => (delivery.state === "skipped") === (delivery.skippedReason !== null), {
    error: "skippedReason is set exactly when the state is skipped",
    path: ["skippedReason"],
  }) satisfies z.ZodType<Delivery>;

export const jobSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("poll"), source: slugSchema }),
  z.object({ kind: z.literal("read"), entry: hashSchema }),
  z.object({ kind: z.literal("deliver"), route: text }),
  z.object({ kind: z.literal("digest"), digest: slugSchema, period: z.iso.date() }),
]) satisfies z.ZodType<Job>;

export const storedSchema = z.object({
  key: z.string(),
  value: z.json(),
  version: ordinal,
}) satisfies z.ZodType<Stored>;

export const pollScheduleSchema = z.object({
  source: slugSchema,
  nextPollAt: epochMs,
  claimedUntil: epochMs.nullable(),
  lastPolledAt: epochMs.nullable(),
  consecutiveFailures: count,
}) satisfies z.ZodType<PollSchedule>;

export const incidentSchema = z.object({
  subject: slugSchema,
  stage: stageSchema,
  openedAt: epochMs,
  lastFailedAt: epochMs,
  failures: ordinal,
  lastErrorCode: text,
  lastMessage: z.string(),
  announcedAt: epochMs.nullable(),
}) satisfies z.ZodType<Incident>;
