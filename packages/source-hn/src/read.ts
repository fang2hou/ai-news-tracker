import { rubricPublishable } from "@tracker/editorial";
import { documentSchema, logLinkedPage, promptHash, readLinkedPage } from "@tracker/engine";
import type { Block, Document, Entry, Original, ReadContext, ReadOutcome } from "@tracker/engine";
import { AppError, cleanModelText, parse, publicLink, sha256Hex } from "@tracker/kernel";

import { z } from "zod";

import { commentTree, discussionUrl, story as readStory } from "./api.ts";
import type { Comment, Story } from "./api.ts";
import type { HnConfig } from "./config.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import { stanceLabel } from "./labels.ts";
import { PROSE_LIMITS, deepPrompt, deepSchema, deepSystem } from "./prompt.ts";
import type { DeepAnswer, Evidence } from "./prompt.ts";
import { READING, readRow, readingKey, readingRowSchema, storyKey } from "./state.ts";
import type { ReadingRow } from "./state.ts";

const HOUR_MS = 3_600_000;
const MAX_STANCES = 4;
// A comment longer than this adds little the reading needs, and the budget goes further.
const MAX_COMMENT_CHARS = 1500;
const NO_MODEL = "none";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The parts of the evidence that are the story's own: the earlier reading it may carry is not.
const originalSchema = z.object({
  title: z.string(),
  piece: z
    .object({
      title: z.string().nullable(),
      text: z.string(),
      truncated: z.literal(true).optional(),
    })
    .nullable(),
  comments: z.array(z.object({ text: z.string() })),
});

export const NOTHING = {
  unavailable: "story_unavailable",
  noEvidence: "no_evidence",
  notPublishable: "rubric_not_publishable",
} as const;

/**
 * The comments a reading sends, in display order: on a refresh the ones the previous reading did
 * not see come first, so the budget goes to what is new. At most `max` comments, each cut to 1,500
 * characters, within `budget` characters in all.
 */
export function selectComments(
  comments: readonly Comment[],
  readBefore: readonly number[],
  max: number,
  budget: number,
): Comment[] {
  const read = new Set(readBefore);
  const ordered = [
    ...comments.filter((comment) => !read.has(comment.id)),
    ...comments.filter((comment) => read.has(comment.id)),
  ];
  const selected: Comment[] = [];
  let remaining = budget;
  for (const comment of ordered) {
    if (remaining <= 0 || selected.length === max) break;
    const text = comment.text.slice(0, Math.min(remaining, MAX_COMMENT_CHARS)).trim();
    if (text === "") continue;
    selected.push({ ...comment, text });
    remaining -= text.length;
  }
  return selected;
}

// The newest reading of the story before this revision, which a refresh updates.
async function priorReading(
  ctx: ReadContext,
  id: number,
  revision: number,
): Promise<ReadingRow | null> {
  const [stored] = await ctx.state.list(READING, {
    from: `${storyKey(id)}:`,
    to: readingKey(id, revision),
    reverse: true,
    limit: 1,
  });
  return stored === undefined ? null : readRow(readingRowSchema, stored, "hn reading row").value;
}

// Finish required comment requests before spending the remaining lease on optional recovery.
async function gatherEvidence(
  ctx: ReadContext,
  config: HnConfig,
  story: Story,
  facts: Facts,
  prior: ReadingRow | null,
  revision: number,
): Promise<{ evidence: Evidence; commentIds: number[] }> {
  const budget = config.read.evidenceChars;
  const pieceLimit = Math.ceil(budget * 0.75);
  const comments = await commentTree(ctx.fetch, story, {
    requests: config.read.commentRequests,
    concurrency: config.fetchConcurrency,
  });
  const linked =
    story.url === null
      ? null
      : await readLinkedPage(ctx, story.url, {
          bytes: config.read.pageBytes,
          timeoutMs: config.read.pageTimeoutMs,
          pieceChars: pieceLimit,
        });
  const page = linked?.page ?? null;
  const source = page ?? (story.text === null ? null : { title: null, text: story.text });
  const piece: Evidence["piece"] =
    source === null
      ? null
      : {
          title: source.title,
          text: source.text.slice(0, pieceLimit).trim(),
          ...(page !== null && linked?.truncated === true ? { truncated: true } : {}),
        };
  const hasPiece = piece !== null && piece.text !== "";
  const selected = selectComments(
    comments,
    prior?.commentIds ?? [],
    config.read.maxComments,
    budget - (piece?.text.length ?? 0),
  );
  if (story.url !== null && linked !== null) {
    const pieceUsed = page !== null && hasPiece;
    await logLinkedPage(ctx, story.url, linked, {
      revision,
      pieceUsed,
      fallback: pieceUsed
        ? "none"
        : hasPiece
          ? "post_text"
          : selected.length > 0
            ? "discussion"
            : "nothing",
    });
  }
  return {
    evidence: {
      title: story.title,
      hackerNews: { level: facts.level, points: facts.points, comments: facts.comments },
      url: story.url,
      piece: piece === null || piece.text === "" ? null : piece,
      comments: selected.map(({ depth, text }) => ({ depth, text })),
      prior:
        prior === null
          ? null
          : { summary: prior.summary, points: prior.points, discussion: prior.discussion },
    },
    commentIds: selected.map((comment) => comment.id),
  };
}

function pointsBlock(answer: DeepAnswer, locale: string): Block | null {
  const items = answer.points.flatMap((point) => {
    const text = cleanModelText(point.text, { limit: PROSE_LIMITS.point, locale });
    if (text === null) return [];
    const note =
      point.implication === null
        ? null
        : cleanModelText(point.implication, { limit: PROSE_LIMITS.implication, locale });
    return [{ text, ...(note === null ? {} : { note }) }];
  });
  return items.length === 0 ? null : { kind: "points", items };
}

function discussionBlock(answer: DeepAnswer, ctx: ReadContext): Block | null {
  if (answer.discussion === null) return null;
  const locale = ctx.locale.id;
  const summary = cleanModelText(answer.discussion.summary, {
    limit: PROSE_LIMITS.discussion,
    locale,
  });
  if (summary === null) return null;
  const stances = answer.discussion.stances.slice(0, MAX_STANCES).flatMap((stance) => {
    const text = cleanModelText(stance.text, { limit: PROSE_LIMITS.stance, locale });
    if (text === null) return [];
    return [{ label: stanceLabel(locale, stance.side), text }];
  });
  return { kind: "discussion", summary, stances };
}

/**
 * Reads one story: the linked page (or a text post's body) and a bounded selection of its comments
 * are the evidence, one `deep` call writes the document and scores the rubric, and the program
 * builds the document from cleaned text and links it owns. A story that is gone, or has nothing
 * to read, is `nothing` without a model call; a rubric that finds nothing worth publishing is
 * `nothing` after it. What the reading saw is kept for the refresh that may follow.
 */
export async function readHnStory(
  ctx: ReadContext,
  config: HnConfig,
  entry: Entry,
): Promise<ReadOutcome<Judgment>> {
  const facts = parse(factsSchema, entry.facts, "hn entry facts");
  const id = facts.storyId;
  const system = deepSystem(config.profile, ctx.locale);
  const prompt = { promptHash: await promptHash(system, deepSchema) };
  const story = await readStory(ctx.fetch, id);
  if (story === null) {
    const inputHash = await sha256Hex(JSON.stringify(["hn", id, NOTHING.unavailable]));
    return {
      kind: "nothing",
      reason: NOTHING.unavailable,
      inputHash,
      ...prompt,
      model: NO_MODEL,
      usage: null,
    };
  }
  const prior = await priorReading(ctx, id, entry.revision);
  const { evidence, commentIds } = await gatherEvidence(
    ctx,
    config,
    story,
    facts,
    prior,
    entry.revision,
  );
  const user = deepPrompt(evidence);
  const inputHash = await sha256Hex(user);
  if (evidence.piece === null && evidence.comments.length === 0) {
    return {
      kind: "nothing",
      reason: NOTHING.noEvidence,
      inputHash,
      ...prompt,
      model: NO_MODEL,
      usage: null,
    };
  }
  if (ctx.now() >= ctx.deadline) {
    throw new AppError("timeout", "The reading ran out of time before the model call", {
      details: { id },
    });
  }
  const { value, model, usage } = await ctx.llm.object({
    role: "deep",
    system,
    prompt: user,
    schema: deepSchema,
    timeoutMs: ctx.deadline - ctx.now(),
  });
  const summary = cleanModelText(value.summary, {
    limit: PROSE_LIMITS.summary,
    locale: ctx.locale.id,
  });
  const points = pointsBlock(value, ctx.locale.id);
  const discussion = discussionBlock(value, ctx);
  await ctx.state.put(
    READING,
    readingKey(id, entry.revision),
    {
      revision: entry.revision,
      at: ctx.now(),
      comments: story.comments,
      commentIds,
      summary: summary ?? "",
      points: points?.kind === "points" ? points.items.map((item) => item.text) : [],
      discussion: discussion?.kind === "discussion" ? discussion.summary : null,
      rubric: value.rubric,
    },
    { expiresAt: story.publishedAt + (config.refresh.maxAgeHours + 1) * HOUR_MS },
  );
  if (!rubricPublishable(value.rubric)) {
    return { kind: "nothing", reason: NOTHING.notPublishable, inputHash, ...prompt, model, usage };
  }
  if (summary === null || points === null) {
    throw new AppError("invalid_response", "The reading has no readable summary or point", {
      details: { id, model },
    });
  }
  const headline = (value.headline === null ? null : cleanModelText(value.headline)) ?? entry.title;
  const document: Document = parse(
    documentSchema,
    {
      headline,
      summary,
      blocks: discussion === null ? [points] : [points, discussion],
      links: { source: publicLink(entry.url) ?? discussionUrl(id), discussion: discussionUrl(id) },
    },
    "hn document",
  );
  return {
    kind: "document",
    document,
    judgment: value.rubric,
    inputHash,
    ...prompt,
    model,
    // Copied so the bytes sit on an `ArrayBuffer` under the Workers types too, whose `encode` is
    // typed over any `ArrayBufferLike`.
    evidenceRef: await ctx.blobs.put(new Uint8Array(encoder.encode(user))),
    usage,
  };
}

/**
 * A story's original from the evidence its reading kept: the linked page or the text post, and
 * the comments read with it. The earlier reading a refresh carries is left out.
 */
export function originalStory(evidence: Uint8Array): Original {
  const kept = parse(originalSchema, JSON.parse(decoder.decode(evidence)), "hn evidence");
  return {
    title: kept.piece?.title ?? kept.title,
    text: kept.piece?.text ?? null,
    discussion: kept.comments.map((comment) => comment.text),
    ...(kept.piece?.truncated === true ? { truncated: true } : {}),
  };
}
