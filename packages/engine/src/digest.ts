import type { Logger } from "@tracker/kernel";
import { z } from "zod";

import type { Document } from "./document.ts";
import type { BlobStore, LocaleId, LocalePack } from "./ports.ts";
import { hashSchema, reasonSchema, slugSchema, usageSchema } from "./records.ts";
import type { Entry, Usage } from "./records.ts";
import type { Llm, LlmDeps, Original } from "./source.ts";

/**
 * When a digest's issues close and come out, in the deployment's time zone. A daily window ends
 * at `closesAt` every day; a weekly one at `closesAt` on `weekday`. Each window starts where the
 * previous one ended, so every listed entry falls in exactly one issue of a digest.
 */
export interface DigestSchedule {
  readonly every: "day" | "week";
  // ISO weekday a weekly window closes on: 1 is Monday, 7 is Sunday. Only for `every: "week"`.
  readonly weekday?: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  // HH:MM, local time.
  readonly closesAt: string;
  // Writing starts this many minutes after the window closes.
  readonly writeAfterMinutes: number;
  // The issue comes out, on the site and to its output, this many minutes after the window
  // closes, or as soon as it is written when that is later.
  readonly publishAfterMinutes: number;
  // Past this many hours after the window closes, a period that never started is left alone and
  // an issue not yet sent is no longer sent.
  readonly staleAfterHours: number;
}

/** One period of a digest: its key, its window and its times, all epoch ms. */
export interface DigestPeriod {
  // The local date the window closes on, YYYY-MM-DD.
  readonly key: string;
  // Inclusive.
  readonly windowStart: number;
  // Exclusive.
  readonly windowEnd: number;
  readonly writeAt: number;
  readonly publishAt: number;
  readonly staleAt: number;
}

/** The part of a period an issue keeps: its key and its window. */
export type IssueWindow = Pick<DigestPeriod, "key" | "windowStart" | "windowEnd">;

/** A reference from an issue's prose to an entry, with the label the entry is linked by. */
export interface DigestRef {
  readonly entry: string;
  readonly label: string;
}

export interface DigestParagraph {
  readonly text: string;
  // The entries the paragraph draws on, in the order it names them.
  readonly refs: readonly DigestRef[];
}

export interface DigestSection {
  readonly heading: string;
  readonly paragraphs: readonly DigestParagraph[];
}

/**
 * What an issue says. Every link a reader sees is built from `refs`, which name entries; the
 * prose itself holds no link and no markup but inline code, like a document's.
 */
export interface DigestBody {
  readonly headline: string;
  readonly lede: string | null;
  readonly sections: readonly DigestSection[];
}

/** One listed entry in a digest's window, with its current reading's document. */
export interface DigestItem {
  readonly entry: Entry;
  readonly document: Document;
  // The blob of the original material the reading was written from, when the source kept one.
  readonly evidenceRef: string | null;
  // Whether a delivery of the entry was sent for real to any output.
  readonly delivered: boolean;
  // Whether the entry is a release of a tool, by its source.
  readonly release: boolean;
}

export interface DigestInput {
  readonly window: IssueWindow;
  // Every entry listed in the window that has a document, newest first, on a writer's first step.
  // Empty on a step that continues a draft, which holds what the writer kept of them; the writer
  // reads the window again with `DigestContext.window` if it must start over.
  readonly items: readonly DigestItem[];
  // What the writer's previous step returned as its draft, or null on the first step.
  readonly draft: unknown;
}

export interface DigestContext {
  now(): number;
  // Epoch ms after which the writer must stop starting work.
  readonly deadline: number;
  // True on the step's last attempt: a writer then keeps what it can rather than fail the issue.
  readonly lastAttempt: boolean;
  readonly log: Logger;
  readonly locale: LocalePack;
  readonly timeZone: string;
  readonly blobs: Pick<BlobStore, "get">;
  // The model client the digest asked for: the deployment's, or the digest's own. It rejects with
  // `ai_paused` while AI is paused, like a source's.
  readonly llm: Llm;
  // The original a source's evidence blob holds, read by that source, or null when the source
  // reads none or the evidence is gone. A store failure rejects with a retryable error.
  original(source: string, evidenceRef: string): Promise<Original | null>;
  // The window's items as `DigestInput.items` gives them on a first step, read now.
  window(): Promise<readonly DigestItem[]>;
}

export type DigestOutcome =
  | {
      readonly kind: "issue";
      readonly body: DigestBody;
      readonly inputHash: string;
      readonly promptHash: string;
      readonly model: string;
      // The blob of the input the model was given, kept so an issue's claims can be traced.
      readonly evidenceRef: string | null;
      readonly usage: Usage | null;
    }
  // Nothing in the window was worth an issue: nothing is published or sent.
  | { readonly kind: "nothing"; readonly reason: string }
  // The writer has more to do than one lease holds: the engine keeps the draft, a JSON value, and
  // calls the writer again in a new lease with it as the input's `draft`.
  | { readonly kind: "draft"; readonly draft: unknown };

/**
 * A periodic piece written across many entries, such as a daily brief or a weekly report. The
 * engine schedules its issues, gathers each window's entries, stores what `write` returns once
 * per period, publishes it on the site and sends it to the output `to` names, never twice. A
 * writer with more work than one lease holds returns drafts, one step per lease, until it returns
 * the issue.
 */
export interface Digest {
  readonly id: string;
  // The digest's name, per locale: the site's navigation and the issue titles use it.
  readonly title: Readonly<Record<LocaleId, string>>;
  readonly schedule: DigestSchedule;
  // The output key an issue is sent to. Absent: the issue lives on the site only.
  readonly to?: string;
  // The model client this digest writes with, built from the platform's parts like the
  // deployment's: a long piece can give each model attempt a longer limit. Absent: the
  // deployment's client.
  readonly llm?: (deps: LlmDeps) => Llm;
  write(ctx: DigestContext, input: DigestInput): Promise<DigestOutcome>;
}

const text = z.string().min(1);
const epochMs = z.number().int().nonnegative();
const count = z.number().int().nonnegative();

export const digestRefSchema = z.strictObject({
  entry: hashSchema,
  label: text.max(200),
}) satisfies z.ZodType<DigestRef>;

// The most UTF-16 code units each text of a stored body may hold.
export const DIGEST_LIMITS = {
  headline: 200,
  lede: 2000,
  heading: 100,
  paragraph: 4000,
  sections: 12,
} as const;

export const digestBodySchema = z.strictObject({
  headline: text.max(DIGEST_LIMITS.headline),
  lede: text.max(DIGEST_LIMITS.lede).nullable(),
  sections: z
    .array(
      z.strictObject({
        heading: text.max(DIGEST_LIMITS.heading),
        paragraphs: z
          .array(
            z.strictObject({
              text: text.max(DIGEST_LIMITS.paragraph),
              refs: z.array(digestRefSchema).max(20),
            }),
          )
          .min(1)
          .max(10),
      }),
    )
    .min(1)
    .max(DIGEST_LIMITS.sections),
}) satisfies z.ZodType<DigestBody>;

// HH:MM on a 24-hour clock.
export const clockTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);

export const digestScheduleSchema = z
  .strictObject({
    every: z.enum(["day", "week"]),
    weekday: z.literal([1, 2, 3, 4, 5, 6, 7]).exactOptional(),
    closesAt: clockTimeSchema,
    writeAfterMinutes: z.number().int().nonnegative(),
    publishAfterMinutes: z.number().int().nonnegative(),
    staleAfterHours: z.number().int().positive(),
  })
  .refine((schedule) => (schedule.every === "week") === (schedule.weekday !== undefined), {
    error: "a weekday is set exactly when the digest is weekly",
    path: ["weekday"],
  })
  .refine((schedule) => schedule.publishAfterMinutes >= schedule.writeAfterMinutes, {
    error: "an issue cannot come out before it is written",
    path: ["publishAfterMinutes"],
  })
  .refine((schedule) => schedule.staleAfterHours * 60 > schedule.publishAfterMinutes, {
    error: "an issue must come out before it goes stale",
    path: ["staleAfterHours"],
  }) satisfies z.ZodType<DigestSchedule>;

export type IssueState = "queued" | "writing" | "written" | "skipped" | "failed";
export type IssueSendState = "pending" | "sending" | "sent" | "failed" | "unknown" | "expired";

/**
 * One digest's issue for one period. Writing and sending each settle once: an issue is written
 * at most once per period, and its send follows the rules of a delivery, so `sent` and `unknown`
 * are final and an ambiguous send is never retried.
 */
export interface Issue {
  // `<digest>:<period>`.
  readonly id: string;
  readonly digest: string;
  readonly period: string;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly publishAt: number;
  readonly staleAt: number;
  readonly state: IssueState;
  readonly attempts: number;
  // When the issue next needs work, or null when nothing is left to do.
  readonly wakeAt: number | null;
  readonly body: DigestBody | null;
  readonly skippedReason: string | null;
  // How many entries with a document the window held.
  readonly itemCount: number;
  readonly model: string | null;
  readonly promptHash: string | null;
  readonly inputHash: string | null;
  readonly evidenceRef: string | null;
  readonly usage: Usage | null;
  readonly writtenAt: number | null;
  readonly lastErrorCode: string | null;
  // The blob of the writer's last draft while the issue is being written in steps, otherwise null.
  readonly draftRef: string | null;
  // Null when the digest has no output, or until the issue is written.
  readonly sendState: IssueSendState | null;
  readonly sendAttempts: number;
  readonly providerMessageId: string | null;
  readonly sendErrorCode: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
}

export const periodKeySchema = z.iso.date();

export const issueSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*:\d{4}-\d{2}-\d{2}$/u),
    digest: slugSchema,
    period: periodKeySchema,
    windowStart: epochMs,
    windowEnd: epochMs,
    publishAt: epochMs,
    staleAt: epochMs,
    state: z.enum(["queued", "writing", "written", "skipped", "failed"]),
    attempts: count,
    wakeAt: epochMs.nullable(),
    body: digestBodySchema.nullable(),
    skippedReason: reasonSchema.nullable(),
    itemCount: count,
    model: text.nullable(),
    promptHash: hashSchema.nullable(),
    inputHash: hashSchema.nullable(),
    evidenceRef: text.nullable(),
    usage: usageSchema.nullable(),
    writtenAt: epochMs.nullable(),
    lastErrorCode: text.nullable(),
    draftRef: text.nullable(),
    sendState: z.enum(["pending", "sending", "sent", "failed", "unknown", "expired"]).nullable(),
    sendAttempts: count,
    providerMessageId: text.nullable(),
    sendErrorCode: text.nullable(),
    createdAt: epochMs,
    updatedAt: epochMs,
    version: z.number().int().positive(),
  })
  .refine((issue) => issue.id === issueId(issue.digest, issue.period), {
    error: "the id is the digest and the period",
    path: ["id"],
  })
  .refine((issue) => (issue.state === "written") === (issue.body !== null), {
    error: "a body is set exactly when the issue is written",
    path: ["body"],
  })
  .refine((issue) => (issue.state === "skipped") === (issue.skippedReason !== null), {
    error: "skippedReason is set exactly when the issue is skipped",
    path: ["skippedReason"],
  })
  .refine(
    (issue) => issue.draftRef === null || issue.state === "queued" || issue.state === "writing",
    { error: "only an issue still being written keeps a draft", path: ["draftRef"] },
  )
  .refine((issue) => issue.sendState === null || issue.state === "written", {
    error: "only a written issue is sent",
    path: ["sendState"],
  }) satisfies z.ZodType<Issue>;

export function issueId(digest: string, period: string): string {
  return `${digest}:${period}`;
}

/** What an output receives to send one issue: self-contained, like an `OutputMessage`. */
export interface IssueMessage {
  readonly digest: { readonly id: string; readonly title: string };
  readonly window: IssueWindow;
  readonly timeZone: string;
  readonly headline: string;
  readonly lede: string | null;
  readonly sections: readonly {
    readonly heading: string;
    readonly paragraphs: readonly {
      readonly text: string;
      readonly links: readonly { readonly label: string; readonly url: string }[];
    }[];
  }[];
  // The issue's page on the reader site.
  readonly url: string;
}
