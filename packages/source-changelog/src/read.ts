import { documentSchema, promptHash } from "@tracker/engine";
import type { Block, Document, Entry, LocalePack, ReadContext, ReadOutcome } from "@tracker/engine";
import { AppError, cleanModelText, parse, publicLink, sha256Hex } from "@tracker/kernel";

import type { ChangelogConfig } from "./config.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import { CATEGORY_MARKS, POINTS_TITLES, categoryLabel } from "./labels.ts";
import {
  CATEGORIES,
  MAX_POINTS,
  PROSE_LIMITS,
  releasePrompt,
  responseSchema,
  systemPrompt,
} from "./prompt.ts";
import type { Response } from "./prompt.ts";

const NOTHING = "no_engineer_facing_change";
const NO_NOTES = "no_release_notes";
const NO_MODEL = "none";
const decoder = new TextDecoder();

// The model ends with the points that matter least, so the cap keeps its first readable ones,
// with every breaking change ahead of them since the model may place one late beside its
// related features; only then are they grouped by category for the reader.
function pointsBlock(response: Response, locale: LocalePack): Block | null {
  const readable = response.points.flatMap((point) => {
    const text = cleanModelText(point.text, { limit: PROSE_LIMITS.point, locale: locale.id });
    if (text === null) return [];
    const note =
      point.implication === null
        ? null
        : cleanModelText(point.implication, {
            limit: PROSE_LIMITS.implication,
            locale: locale.id,
          });
    return [{ category: point.category, text, note }];
  });
  const kept = [
    ...readable.filter((point) => point.category === "breaking"),
    ...readable.filter((point) => point.category !== "breaking"),
  ].slice(0, MAX_POINTS);
  const items = kept
    .toSorted((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category))
    .map(({ category, text, note }) => ({
      text,
      ...(note === null ? {} : { note }),
      label: categoryLabel(locale.id, category),
      mark: CATEGORY_MARKS[category],
      ...(category === "breaking" ? { strong: true } : {}),
    }));
  return items.length === 0 ? null : { kind: "points", title: POINTS_TITLES[locale.id], items };
}

// Where a release came from, as the prompt names it and the document links it: a watched page,
// or a release page on GitHub.
function describe(config: ChangelogConfig, facts: Facts, entry: Entry) {
  if (facts.kind === "page") {
    const watch = config.watch.find((one) => one.kind === "page" && one.id === facts.product);
    return {
      product: watch?.label ?? facts.product,
      surface: facts.surface,
      source: watch?.kind === "page" ? watch.pageUrl : entry.url,
    };
  }
  const watch = config.watch.find((one) => one.kind === "github" && one.repo === facts.repo);
  return { product: watch?.label ?? facts.repo, surface: null, source: entry.url };
}

/**
 * Reads one release: its notes from the blob are the evidence, the model writes the reading,
 * and the program builds the document. The headline is the entry's own title and the only
 * link is the watched page, or the release's page on GitHub. Empty notes are `nothing` without
 * a model call. A release the model finds nothing in for an engineer (impact 0, or
 * no points) is `nothing`; a reading whose prose the cleaner empties is a model slip and fails
 * as `invalid_response`, so it is read again rather than stored.
 */
export async function readRelease(
  ctx: ReadContext,
  config: ChangelogConfig,
  entry: Entry,
): Promise<ReadOutcome<Judgment>> {
  const facts = parse(factsSchema, entry.facts, "changelog entry facts");
  const bytes = await ctx.blobs.get(facts.notesRef);
  if (bytes === null) {
    throw new AppError("not_found", `The notes of ${entry.key} are missing`, {
      details: { key: entry.key, notesRef: facts.notesRef },
    });
  }
  const notes = decoder.decode(bytes);
  const origin = describe(config, facts, entry);
  const system = systemPrompt(ctx.locale);
  const prompt = releasePrompt({
    product: origin.product,
    title: entry.title,
    surface: origin.surface,
    version: facts.version,
    notes,
  });
  const hashes = {
    inputHash: await sha256Hex(notes),
    promptHash: await promptHash(system, responseSchema),
  };
  // A tag with no changelog section has nothing to read; asking a model would only invent.
  if (notes.trim() === "") {
    return { kind: "nothing", reason: NO_NOTES, ...hashes, model: NO_MODEL, usage: null };
  }
  const { value, model, usage } = await ctx.llm.object({
    role: "deep",
    system,
    prompt,
    schema: responseSchema,
    timeoutMs: ctx.deadline - ctx.now(),
  });

  if (value.impact === 0 || value.points.length === 0) {
    return { kind: "nothing", reason: NOTHING, ...hashes, model, usage };
  }
  const summary = cleanModelText(value.summary, {
    limit: PROSE_LIMITS.summary,
    locale: ctx.locale.id,
  });
  const points = pointsBlock(value, ctx.locale);
  if (summary === null || points === null) {
    throw new AppError("invalid_response", "The reading has no readable summary or point", {
      details: { key: entry.key, model },
    });
  }
  const source = publicLink(origin.source);
  if (source === null) {
    throw new AppError("internal", `The page of ${entry.key} has no public link`);
  }
  const document: Document = parse(
    documentSchema,
    { headline: entry.title, summary, blocks: [points], links: { source } },
    "changelog document",
  );
  return {
    kind: "document",
    document,
    judgment: { impact: value.impact },
    ...hashes,
    model,
    evidenceRef: facts.notesRef,
    usage,
  };
}
