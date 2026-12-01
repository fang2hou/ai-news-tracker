import type { PollContext } from "@tracker/engine";
import { AppError, isAppError } from "@tracker/kernel";

import type { ChangelogConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import { pollPage } from "./page.ts";

function asAppError(error: unknown): AppError {
  return isAppError(error)
    ? error
    : new AppError("internal", "A changelog page failed unexpectedly", { cause: error });
}

/**
 * Polls every watched product in turn. One product failing does not stop the others: each
 * failure is logged, and once the rest have run the first is thrown again with the ids of all
 * that failed, keeping its code and therefore its kind. Products the deadline leaves out are
 * polled next time.
 */
export async function pollChangelog(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
): Promise<void> {
  const failed: { readonly product: string; readonly error: AppError }[] = [];
  for (const watch of config.watch) {
    if (ctx.now() >= ctx.deadline) {
      ctx.log.warn("changelog.deadline_reached", { next: watch.id });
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
  const first = failed[0];
  if (first === undefined) return;
  const products = failed.map((failure) => failure.product);
  throw new AppError(first.error.code, `Changelog polling failed for ${products.join(", ")}`, {
    cause: first.error,
    details: { products, codes: failed.map((failure) => failure.error.code) },
  });
}
