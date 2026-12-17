import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { digestPeriod, periodKeySchema } from "@tracker/engine";
import type { Deployment, Digest, DigestPeriod } from "@tracker/engine";
import { AppError, parse } from "@tracker/kernel";
import { z } from "zod";

const stepsSchema = z.coerce.number().int().positive();

export interface WriteIssueArgs {
  readonly digest: Digest;
  readonly periodKey: string;
  readonly period: DigestPeriod;
  readonly out: string | undefined;
  readonly export: string | undefined;
  readonly post: boolean;
  readonly draft: string | undefined;
  readonly steps: number | undefined;
}

/**
 * The local writer's arguments, checked before anything is read or asked of a model. `--post`
 * posts to the test webhook, so it is refused for a digest that has no output: the weekly report
 * lives on the site only.
 */
export function writeIssueArgs(
  args: readonly string[],
  deployment: Pick<Deployment, "digests" | "timeZone">,
): WriteIssueArgs {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: "string" },
      export: { type: "string" },
      post: { type: "boolean", default: false },
      draft: { type: "string" },
      steps: { type: "string" },
    },
  });
  const [digestId, periodArg] = positionals;
  const digest = deployment.digests?.find((one) => one.id === digestId);
  if (digest === undefined || periodArg === undefined) {
    const known = (deployment.digests ?? []).map((one) => one.id).join(", ");
    throw new AppError("invalid_config", `Usage: write-issue.ts <${known}> <YYYY-MM-DD>`);
  }
  if (values.post && digest.to === undefined) {
    throw new AppError(
      "invalid_config",
      `The ${digest.id} digest has no output and is never posted: it lives on the site only, so --post is refused`,
    );
  }
  const periodKey = parse(periodKeySchema, periodArg, "period");
  return {
    digest,
    periodKey,
    period: digestPeriod(digest.schedule, deployment.timeZone, periodKey),
    out: values.out,
    export: values.export,
    post: values.post,
    draft: values.draft,
    steps: values.steps === undefined ? undefined : parse(stepsSchema, values.steps, "--steps"),
  };
}

// A draft as the local writer saves it: the digest, the period and the step that left it.
export const savedDraftSchema = z.strictObject({
  digest: z.string(),
  period: z.string(),
  step: z.int().positive(),
  draft: z.unknown(),
});
export type SavedDraft = z.infer<typeof savedDraftSchema>;

/**
 * The saved draft `--draft` names, checked against the command's digest and period before
 * anything is exported or asked of a model.
 */
export function savedDraft(path: string, digest: Digest, periodKey: string): SavedDraft {
  const saved = parse(savedDraftSchema, JSON.parse(readFileSync(path, "utf8")), "saved draft");
  if (saved.digest !== digest.id || saved.period !== periodKey) {
    throw new AppError(
      "invalid_config",
      `The draft is of ${saved.digest} ${saved.period}, not ${digest.id} ${periodKey}`,
    );
  }
  return saved;
}
