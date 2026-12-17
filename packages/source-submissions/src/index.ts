import type { Source } from "@tracker/engine";

import { forceAction } from "./actions/force.ts";
import { mcpAction, mcpEnabled } from "./actions/mcp.ts";
import { submitAction } from "./actions/submit.ts";
import { parseConfig } from "./config.ts";
import type { SubmissionsOptions } from "./config.ts";
import { decideSubmission, submissionRule } from "./decide.ts";
import { explainSubmission } from "./explain.ts";
import { factsSchema } from "./facts.ts";
import type { Facts } from "./facts.ts";
import { judgmentSchema } from "./judgment.ts";
import type { Judgment } from "./judgment.ts";
import { SOURCE_TITLES } from "./labels.ts";
import { submitPage } from "./pages/submit.ts";
import { originalSubmission, readSubmission } from "./read.ts";

/**
 * Reader submissions: a link and a note arrive through the `submit` action, the engine reads the
 * page and judges it on the editorial rubric with a reason for each score, and a declined one can
 * be published anyway through the `force` action by someone the platform identified. Throws
 * `invalid_config` at startup when the options are invalid.
 */
export function submissions(options: SubmissionsOptions): Source<Facts, Judgment> {
  const config = parseConfig(options);
  return {
    id: "submissions",
    pollEveryMinutes: null,
    facts: factsSchema,
    judgment: judgmentSchema,
    rule: submissionRule(config),
    title: SOURCE_TITLES,
    read: (ctx, entry) => readSubmission(ctx, config, entry),
    decide: (input) => decideSubmission(config, input),
    explain: explainSubmission,
    original: originalSubmission,
    pages: { "": submitPage(config) },
    actions: {
      submit: submitAction(config),
      force: forceAction(),
      ...(mcpEnabled(config) ? { mcp: mcpAction(config) } : {}),
    },
  };
}

export type { SubmissionsOptions } from "./config.ts";
export { remember as rememberSubmission } from "./recent.ts";
export type { Facts } from "./facts.ts";
export type { Judgment } from "./judgment.ts";
export { offlineSubmission } from "./offline.ts";
