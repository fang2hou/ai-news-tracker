import type { Source } from "@tracker/engine";

import { parseConfig } from "./config.ts";
import type { HnOptions } from "./config.ts";
import { decideStory, storyRule } from "./decide.ts";
import { explainStory } from "./explain.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import { judgmentSchema } from "./judgment.ts";
import type { Judgment } from "./judgment.ts";
import { SOURCE_TITLES } from "./labels.ts";
import { trendPage } from "./pages/trend.ts";
import { pollHn } from "./poll.ts";
import { originalStory, readHnStory } from "./read.ts";

/**
 * The Hacker News source: samples the front page and the stories that left it, mostly through the
 * search API's bulk requests, scores how they move, proposes the ones that pass a gate, reads each story and its discussion,
 * and judges it on the editorial rubric. It mounts the trend board at `/s/hn/trend`. Every option has the predecessor's default, so `hn({})`
 * is a working source. Throws `invalid_config` at startup when the options are invalid.
 */
export function hn(options: HnOptions = {}): Source<Facts, Judgment> {
  const config = parseConfig(options);
  return {
    id: "hn",
    pollEveryMinutes: config.pollEveryMinutes,
    facts: factsSchema,
    judgment: judgmentSchema,
    rule: storyRule(config.push),
    title: SOURCE_TITLES,
    // The floor of heat level H1, the first level, so a pulse shows when the story ran hot.
    pulseThreshold: config.heatLevels.h1,
    poll: async (ctx) => {
      await pollHn(ctx, config);
    },
    read: (ctx, entry) => readHnStory(ctx, config, entry),
    decide: (input) => decideStory(config.push, input),
    explain: explainStory,
    original: originalStory,
    pages: { trend: trendPage(config) },
  };
}

export type { HeatLevel, HnOptions } from "./config.ts";
export type { Facts } from "./facts.ts";
export type { Judgment } from "./judgment.ts";
export type { Board } from "./state.ts";
export { BOARD_KEY, META as BOARD_PARTITION } from "./state.ts";
export { offlineHackerNews, offlineScreen, offlineStory, storyPageUrl } from "./offline.ts";
export type { OfflineHackerNews, OfflineStory } from "./offline.ts";
