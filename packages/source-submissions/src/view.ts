import { rubricImportance } from "@tracker/editorial";
import type { Entry, PageContext, Reading } from "@tracker/engine";
import { displayHost } from "@tracker/ui";

import type { SubmissionsConfig } from "./config.ts";
import { decideSubmission } from "./decide.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import { judgmentSchema, scoresOf, weakestDimension } from "./judgment.ts";
import type { Judgment } from "./judgment.ts";
import type { CardReason, StatusCode } from "./labels.ts";

// One submission as the page and the tools show it, read from the entry and its current reading.
export interface Submission {
  readonly entry: Entry;
  readonly facts: Facts | null;
  readonly reading: Reading | null;
  readonly judgment: Judgment | null;
}

type Reader = Pick<PageContext["entries"], "get" | "reading">;

export async function submissionOf(entries: Reader, key: string): Promise<Submission | null> {
  const entry = await entries.get(key);
  if (entry === null) return null;
  const reading = await entries.reading(key);
  const facts = factsSchema.safeParse(entry.facts);
  const judgment =
    reading === null || reading.document === null
      ? null
      : judgmentSchema.safeParse(reading.judgment);
  return {
    entry,
    facts: facts.success ? facts.data : null,
    reading,
    judgment: judgment !== null && judgment.success ? judgment.data : null,
  };
}

/** In review until its first reading, published once listed, declined otherwise. */
export function statusOf(entry: Entry): StatusCode {
  if (entry.listedAt !== null) return "published";
  if (entry.outcome === null && (entry.status === "queued" || entry.status === "reading")) {
    return "pending";
  }
  return "declined";
}

/**
 * Why a judged submission stands where it does: the weakest dimension of a declined one, whether
 * a published one met the bar or was sent anyway, and for one with no rubric, whether its page
 * could not be read or its review did not complete. Null while it is in review.
 */
export function reasonOf(config: SubmissionsConfig, submission: Submission): CardReason | null {
  const status = statusOf(submission.entry);
  if (status === "pending") return null;
  const { judgment, reading } = submission;
  if (judgment === null) {
    return reading === null || reading.nothingReason === null ? "failed" : "nothing";
  }
  if (status === "declined") return weakestDimension(judgment);
  const decided = decideSubmission(config, {
    facts: submission.facts ?? { note: null, submitter: null },
    tags: [],
    publishedAt: null,
    judgment,
  });
  return decided.outcome === "notify" ? "passed" : "promoted";
}

export function importanceOf(judgment: Judgment): number {
  return rubricImportance(scoresOf(judgment));
}

/** The reading's headline, or the link's host and path before there is one. */
export function titleOf(submission: Submission): string {
  const headline = submission.reading?.document?.headline;
  if (headline !== undefined) return headline;
  const url = new URL(submission.entry.url);
  return `${displayHost(url.href)}${url.pathname === "/" ? "" : url.pathname}`;
}
