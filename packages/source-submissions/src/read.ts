import { documentSchema, promptHash } from "@tracker/engine";
import type { Block, Document, Entry, ReadContext, ReadOutcome } from "@tracker/engine";
import { AppError, cleanModelText, isAppError, pageText, parse, sha256Hex } from "@tracker/kernel";
import { displayHost } from "@tracker/ui";

import type { SubmissionsConfig } from "./config.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import { submittedLink } from "./link.ts";
import { PROSE_LIMITS, deepPrompt, deepSchema, deepSystem } from "./prompt.ts";
import type { DeepAnswer, Evidence } from "./prompt.ts";
import { readXPost } from "./x.ts";

const NO_MODEL = "none";
const MAX_HEADLINE_CHARS = 300;
const PAGE_TYPES = new Set(["text/html", "application/xhtml+xml", "text/plain", "text/markdown"]);
const encoder = new TextEncoder();

// Why a reading has nothing to publish: neither the page nor a note could be read.
export const NOTHING_TO_READ = "nothing_to_read";

interface Piece {
  readonly title: string | null;
  readonly text: string;
}

/**
 * The linked page as text, or null when it cannot be read: a blocked or private address, a
 * failure, an error status, a type that is not text, or a page with no text. None of these fail
 * the reading, which falls back to the note.
 */
async function readPage(
  ctx: ReadContext,
  config: SubmissionsConfig,
  url: string,
): Promise<Piece | null> {
  const response = await ctx.fetch(url, {
    headers: { accept: "text/html, application/xhtml+xml, text/plain;q=0.9, text/markdown;q=0.9" },
    timeoutMs: config.read.pageTimeoutMs,
    maxBytes: config.read.pageBytes,
  });
  const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (!response.ok || type === undefined || !PAGE_TYPES.has(type)) {
    ctx.log.info("submissions.page_skipped", { status: response.status, type: type ?? "" });
    await response.body?.cancel();
    return null;
  }
  const body = await response.text();
  const page =
    type === "text/html" || type === "application/xhtml+xml"
      ? pageText(body)
      : { title: null, text: body.trim() };
  if (page.text !== "") return page;
  ctx.log.info("submissions.page_empty", { type });
  return null;
}

/** The submitted link as text: an X post through its reader, any other page as it is served. */
async function readPiece(
  ctx: ReadContext,
  config: SubmissionsConfig,
  url: string,
): Promise<Piece | null> {
  const link = submittedLink(url);
  try {
    if (link?.xPost !== null && link?.xPost !== undefined) {
      const post = await readXPost(ctx.fetch, link.xPost);
      if (post === null) ctx.log.info("submissions.post_unavailable");
      return post;
    }
    return await readPage(ctx, config, url);
  } catch (error) {
    ctx.log.info("submissions.page_unreadable", {
      code: isAppError(error) ? error.code : "internal",
    });
    return null;
  }
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).trimEnd();
}

// A page's own title is the source's words: kept as it is, on one line.
function shownTitle(title: string | null): string | null {
  const line = title?.replace(/\s+/gu, " ").trim() ?? "";
  return line === "" ? null : clip(line, MAX_HEADLINE_CHARS);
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

const slip = (what: string): AppError =>
  new AppError("invalid_response", `The reading has no readable ${what}`);

// The model's reasons, cleaned like any other model text. A reason that cleans to nothing is a
// slip, read again rather than stored without one.
function judgmentOf(answer: DeepAnswer): Judgment {
  const reason = (dimension: keyof DeepAnswer["rubric"]) => {
    const why = cleanModelText(answer.rubric[dimension].why);
    if (why === null) throw slip(`reason for ${dimension}`);
    return { score: answer.rubric[dimension].score, why };
  };
  return {
    fit: reason("fit"),
    impact: reason("impact"),
    substance: reason("substance"),
    evidence: reason("evidence"),
  };
}

function documentOf(
  entry: Entry<Facts>,
  piece: Piece | null,
  answer: DeepAnswer,
  locale: string,
): Document {
  const summary = cleanModelText(answer.summary, { limit: PROSE_LIMITS.summary, locale });
  const points = pointsBlock(answer, locale);
  if (summary === null || points === null) throw slip("summary or point");
  const headline =
    (answer.headline === null ? null : cleanModelText(answer.headline)) ??
    shownTitle(piece?.title ?? null) ??
    clip(`${displayHost(entry.url)}${new URL(entry.url).pathname}`, MAX_HEADLINE_CHARS);
  const submitter = entry.facts.submitter;
  return parse(
    documentSchema,
    {
      headline: clip(headline, MAX_HEADLINE_CHARS),
      summary,
      blocks: [points],
      links: { source: entry.url },
      ...(submitter === null ? {} : { attribution: submitter.name }),
    },
    "submission document",
  );
}

/**
 * Reads one submission: the linked page, or the X post through its reader, and the submitter's
 * note are the evidence, and one `deep` call writes the document and scores the rubric with a
 * reason for each score. The document is written whatever the scores, so that a submission
 * declined by the rule still has something to publish if someone promotes it. Only when neither
 * the page nor a note can be read is the reading `nothing`, without a model call.
 */
export async function readSubmission(
  ctx: ReadContext,
  config: SubmissionsConfig,
  entry: Entry<Facts>,
): Promise<ReadOutcome<Judgment>> {
  const facts = parse(factsSchema, entry.facts, "submission facts");
  const system = deepSystem(config.profile, ctx.locale);
  const hash = await promptHash(system, deepSchema);
  const piece = await readPiece(ctx, config, entry.url);
  if (piece === null && facts.note === null) {
    return {
      kind: "nothing",
      reason: NOTHING_TO_READ,
      inputHash: await sha256Hex(JSON.stringify(["submission", entry.url, NOTHING_TO_READ])),
      promptHash: hash,
      model: NO_MODEL,
      usage: null,
    };
  }
  const evidence: Evidence = {
    url: entry.url,
    title: shownTitle(piece?.title ?? null),
    text: piece === null ? null : clip(piece.text, config.read.evidenceChars),
    note: facts.note,
  };
  const prompt = deepPrompt(evidence);
  if (ctx.now() >= ctx.deadline) {
    throw new AppError("timeout", "The reading ran out of time before the model call");
  }
  const { value, model, usage } = await ctx.llm.object({
    role: "deep",
    system,
    prompt,
    schema: deepSchema,
    timeoutMs: ctx.deadline - ctx.now(),
  });
  const document = documentOf({ ...entry, facts }, piece, value, ctx.locale.id);
  const judgment = judgmentOf(value);
  const [inputHash, evidenceRef] = await Promise.all([
    sha256Hex(prompt),
    ctx.blobs.put(new Uint8Array(encoder.encode(prompt))),
  ]);
  return {
    kind: "document",
    document,
    judgment,
    inputHash,
    promptHash: hash,
    model,
    evidenceRef,
    usage,
  };
}
