import { promotes } from "@tracker/engine";
import type { Entry, PollContext, Standing, VerdictDraft } from "@tracker/engine";

import type { Story } from "./api.ts";
import { HEAT_LEVELS } from "./config.ts";
import type { HeatLevel, HnConfig } from "./config.ts";
import { decideStory } from "./decide.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import type { Judgment } from "./judgment.ts";
import type { Gate } from "./scoring.ts";
import { latestReading } from "./state.ts";
import type { PublishedRow } from "./state.ts";

const HOUR_MS = 3_600_000;

/** How hot one sample of a published story ran. */
export interface Heat {
  readonly heat: number;
  readonly level: HeatLevel | null;
  readonly gates: readonly Gate[];
  readonly points: number;
  readonly comments: number;
}

const levelRank = (level: HeatLevel | null): number =>
  level === null ? 0 : HEAT_LEVELS.indexOf(level) + 1;

/**
 * `facts` raised to `heat`: every gate either opened, the higher level and its heat, and the
 * numbers of the sample that raised them. Null when `heat` opens no new gate and reaches no
 * higher level, so facts never go down.
 */
export function raiseFacts(facts: Facts, heat: Heat): Facts | null {
  const opened = heat.gates.filter((gate) => !facts.gates.includes(gate));
  const hotter = levelRank(heat.level) > levelRank(facts.level);
  if (opened.length === 0 && !hotter) return null;
  const gates = (["G1", "G2", "G3"] as const).filter(
    (gate) => facts.gates.includes(gate) || heat.gates.includes(gate),
  );
  return {
    ...facts,
    heat: hotter ? heat.heat : facts.heat,
    level: hotter ? heat.level : facts.level,
    gates,
    productRelease: facts.productRelease && gates.length === 0,
    points: heat.points,
    comments: heat.comments,
  };
}

// Whether `next` could change the rule's verdict on `facts`: the first engagement gate opened,
// which lifts the product-release floor, or a higher level, which can carry a borderline score
// and sets the tier.
function couldPromote(facts: Facts, next: Facts): boolean {
  return (
    (facts.gates.length === 0 && next.gates.length > 0) ||
    levelRank(next.level) > levelRank(facts.level)
  );
}

function standing(draft: VerdictDraft): Standing & { readonly outcome: VerdictDraft["outcome"] } {
  return { outcome: draft.outcome, tier: draft.outcome === "notify" ? draft.tier : null };
}

function decided(config: HnConfig, story: Story, facts: Facts, judgment: Judgment): VerdictDraft {
  return decideStory(config.push, {
    facts,
    tags: facts.relevance === null ? [] : [facts.relevance],
    publishedAt: story.publishedAt,
    judgment,
  });
}

/** An entry's facts, or null when there is no entry or its facts no longer parse. */
export function entryFacts(entry: Entry<Facts> | null): Facts | null {
  if (entry === null) return null;
  const parsed = factsSchema.safeParse(entry.facts);
  return parsed.success ? parsed.data : null;
}

/** Whether a published story is still young enough for its heat to raise its entry. */
export function raisable(config: HnConfig, story: Story, sampledAt: number): boolean {
  return sampledAt - story.publishedAt <= config.gates.burst.maxAgeHours * HOUR_MS;
}

export interface Raised {
  // The published row's `facts` and `earned` after this poll: the row's own when unchanged.
  readonly facts: Facts | null;
  readonly earned: Facts | null;
  readonly revised: boolean;
}

/**
 * Raises a published story's entry when the story runs hotter than the facts it carries. Its
 * earned facts take every gate it opens and every higher level it reaches; when they could move
 * the verdict up, and the newest reading's rubric (when the reading recorded one) says they do,
 * the entry is revised with them (`reason: "heat_rose"`) and read again. Only an entry at rest on
 * the site is revised; any other waits for a later poll. A row without facts reads them from the
 * entry once, and only when the sample reaches a gate or a level at all.
 */
export async function raiseEntry(
  ctx: PollContext<Facts>,
  config: HnConfig,
  story: Story,
  heat: Heat,
  row: PublishedRow,
): Promise<Raised> {
  const unchanged: Raised = { facts: row.facts, earned: row.earned, revised: false };
  const key = String(story.id);
  let entry: Entry<Facts> | null | undefined;
  let facts = row.facts;
  if (facts === null) {
    if (heat.gates.length === 0 && heat.level === null) return unchanged;
    entry = await ctx.entries.get(key);
    facts = entryFacts(entry);
    if (facts === null) return unchanged;
  }
  const base = row.earned ?? facts;
  const earned = raiseFacts(base, heat) ?? base;
  const kept: Raised = { facts, earned, revised: false };
  if (!couldPromote(facts, earned)) return kept;
  const rubric = (await latestReading(ctx.state, story.id))?.rubric ?? null;
  if (
    rubric !== null &&
    !promotes(
      standing(decided(config, story, facts, rubric)),
      standing(decided(config, story, earned, rubric)),
    )
  ) {
    return kept;
  }
  entry ??= await ctx.entries.get(key);
  if (entry?.status !== "listed") return kept;
  const carried = entryFacts(entry);
  // The entry already carries these facts: an earlier revision this row did not record.
  if (carried !== null && !couldPromote(carried, earned)) return { ...kept, facts: carried };
  const revised = await ctx.entries.revise(key, {
    facts: earned,
    title: story.title,
    reason: "heat_rose",
  });
  ctx.log.info(revised ? "hn.raised" : "hn.raise_deferred", {
    id: story.id,
    gates: [...earned.gates],
    level: earned.level,
    heat: earned.heat,
  });
  return { facts: revised ? earned : facts, earned, revised };
}
