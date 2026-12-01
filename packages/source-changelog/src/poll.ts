import type { PollContext } from "@tracker/engine";
import { AppError, isAppError } from "@tracker/kernel";

import type { ChangelogConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import { pollGitHub } from "./github/poll.ts";
import type { RepoFailure } from "./github/poll.ts";
import { pollPage } from "./page.ts";

function asAppError(error: unknown): AppError {
  return isAppError(error)
    ? error
    : new AppError("internal", "A changelog collector failed unexpectedly", { cause: error });
}

/**
 * Polls every watched page in turn, then every watched GitHub repository. One page or
 * repository failing does not stop the others: each failure is logged, and once the rest have
 * run the first is thrown again with the names of all that failed, keeping its code and
 * therefore its kind. A GitHub rate limit is not a failure. Pages the deadline leaves out are
 * polled next time.
 */
export async function pollChangelog(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
): Promise<void> {
  const failed: RepoFailure[] = [];
  let outOfTime = false;
  for (const watch of config.watch) {
    if (watch.kind !== "page") continue;
    if (ctx.now() >= ctx.deadline) {
      ctx.log.warn("changelog.deadline_reached", { next: watch.id });
      outOfTime = true;
      break;
    }
    try {
      await pollPage(ctx, config, watch);
    } catch (cause) {
      const error = asAppError(cause);
      ctx.log.warn("changelog.page_failed", { product: watch.id, code: error.code });
      failed.push({ product: watch.id, error });
    }
  }
  if (!outOfTime) {
    try {
      failed.push(...(await pollGitHub(ctx, config, asAppError)));
    } catch (cause) {
      const error = asAppError(cause);
      ctx.log.warn("changelog.github_failed", { code: error.code });
      failed.push({ product: "github", error });
    }
  }
  const first = failed[0];
  if (first === undefined) return;
  const products = failed.map((failure) => failure.product);
  throw new AppError(first.error.code, `Changelog polling failed for ${products.join(", ")}`, {
    cause: first.error,
    details: { products, codes: failed.map((failure) => failure.error.code) },
  });
}
