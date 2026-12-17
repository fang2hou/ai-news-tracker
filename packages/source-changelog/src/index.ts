import type { Source } from "@tracker/engine";

import { github, page, parseConfig } from "./config.ts";
import type { ChangelogOptions } from "./config.ts";
import { decideRelease, releaseRule } from "./decide.ts";
import { explainRelease } from "./explain.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import { judgmentSchema } from "./judgment.ts";
import type { Judgment } from "./judgment.ts";
import { SOURCE_TITLES } from "./labels.ts";
import { latestPanel } from "./panel.ts";
import { pollChangelog } from "./poll.ts";
import { originalRelease, readRelease } from "./read.ts";

/**
 * The changelog source: watches product changelog pages and GitHub repositories and turns each
 * new release into an entry, read into a document and judged by its impact. Throws `invalid_config` at startup when
 * the options are invalid.
 */
export function changelog(options: ChangelogOptions): Source<Facts, Judgment> {
  const config = parseConfig(options);
  const thresholds = { freshHours: config.freshHours };
  return {
    id: "changelog",
    pollEveryMinutes: config.pollEveryMinutes,
    facts: factsSchema,
    judgment: judgmentSchema,
    rule: releaseRule(thresholds),
    title: SOURCE_TITLES,
    releases: true,
    poll: (ctx) => pollChangelog(ctx, config),
    read: (ctx, entry) => readRelease(ctx, config, entry),
    decide: (input) => decideRelease(thresholds, input),
    explain: explainRelease,
    original: originalRelease,
    panels: { timeline: latestPanel(config) },
  };
}

export { github, page };
export type {
  ChangelogOptions,
  GitHubOptions,
  GitHubStrategy,
  PageOptions,
  Watch,
} from "./config.ts";
export type { Facts } from "./facts.ts";
export type { Judgment } from "./judgment.ts";
export type { ParserName } from "./parsers/index.ts";
export { offlineRelease } from "./offline.ts";
