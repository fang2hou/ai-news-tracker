import type { Relevance } from "@tracker/editorial";
import type { BaseContext } from "@tracker/engine";
import { isAppError } from "@tracker/kernel";

import type { HnConfig } from "./config.ts";
import { relevancePrompt, relevanceSchema } from "./prompt.ts";
import type { ScreenedStory } from "./prompt.ts";

export interface Candidate extends ScreenedStory {
  // Seen only below the board: it needs the title screen's nomination to qualify at all.
  readonly belowBoard: boolean;
}

export interface Verdict {
  readonly label: Relevance;
  readonly nominated: boolean;
}

/**
 * The stories one poll asks about: the first `maxBatch` in poll order, with the last slot kept
 * for the first story seen only below the board when the board alone would fill the batch, so a
 * product release found by the scan is not starved by a busy board.
 */
export function selectBatch<T extends Candidate>(unjudged: readonly T[], maxBatch: number): T[] {
  const selected = unjudged.slice(0, maxBatch);
  const probe = unjudged.findIndex((story) => story.belowBoard);
  const waiting = unjudged[probe];
  if (maxBatch > 1 && probe >= maxBatch && waiting !== undefined) selected[maxBatch - 1] = waiting;
  return selected;
}

/**
 * One model call on the fast role for a batch of stories, bounded by `timeoutMs`. Any failure,
 * the engine's `ai_paused` included, leaves every story unjudged and is only logged: the poll
 * carries on, and the stories are asked about again next poll. A story the model leaves out, or
 * an id it was not asked about, is ignored the same way.
 */
export async function judge(
  ctx: BaseContext,
  config: HnConfig,
  system: string,
  stories: readonly Candidate[],
  timeoutMs: number,
): Promise<Map<number, Verdict>> {
  const verdicts = new Map<number, Verdict>();
  if (stories.length === 0 || timeoutMs <= 0) return verdicts;
  const asked = new Map(stories.map((story) => [String(story.id), story]));
  try {
    const { value, model, usage } = await ctx.llm.object({
      role: "fast",
      system,
      prompt: relevancePrompt(stories),
      schema: relevanceSchema,
      timeoutMs: Math.min(timeoutMs, config.relevance.timeoutMs),
    });
    for (const answer of value.stories) {
      const story = asked.get(answer.id);
      if (story === undefined) continue;
      verdicts.set(story.id, {
        label: answer.relevance,
        nominated: answer.relevance === "core" && answer.primary_product_release,
      });
    }
    ctx.log.info("hn.relevance.judged", {
      asked: stories.length,
      judged: verdicts.size,
      model,
      usage,
    });
  } catch (error) {
    ctx.log.warn("hn.relevance.failed", {
      asked: stories.length,
      code: isAppError(error) ? error.code : "internal",
    });
  }
  return verdicts;
}
