import type { ActionContext } from "@tracker/engine";
import { isAppError, sameSecret } from "@tracker/kernel";

import type { SubmissionsConfig } from "../config.ts";
import type { Facts } from "../facts.ts";

export const FORM_TYPE = "application/x-www-form-urlencoded";
// Where the source's page is mounted on the site, before the site's base: its index.
export const PAGE_PATH = "/s/submissions/";

export type FormError = "url" | "passphrase" | "unavailable";

/** The page again, showing one submission or a form error: a 303, so a reload never posts again. */
export function backToPage(
  ctx: ActionContext<Facts>,
  params: Readonly<Record<string, string>>,
  anchor?: string,
): Response {
  const query = new URLSearchParams(params).toString();
  const location = `${ctx.sitePath(PAGE_PATH)}${query === "" ? "" : `?${query}`}${anchor === undefined ? "" : `#${anchor}`}`;
  return new Response(null, { status: 303, headers: { location } });
}

// The row of a submission on the page, by its entry id.
export function rowAnchor(entryId: string): string {
  return `s-${entryId.slice(0, 16)}`;
}

/**
 * Whether this request may submit: on an identity deployment, an identified one; on a passphrase
 * deployment, one carrying the passphrase, compared in constant time. A passphrase the platform
 * does not hold makes every submission wait until it is set.
 */
export async function mayAccess(
  ctx: ActionContext<Facts>,
  config: SubmissionsConfig,
  given: string | null,
): Promise<true | FormError> {
  if (config.access === "identity") return ctx.identity === null ? "unavailable" : true;
  let secret: string;
  try {
    secret = await ctx.secrets.get(config.access.passphraseSecret);
  } catch (error) {
    ctx.log.error("submissions.passphrase_missing", {
      code: isAppError(error) ? error.code : "internal",
    });
    return "unavailable";
  }
  return given !== null && (await sameSecret(given, secret)) ? true : "passphrase";
}
