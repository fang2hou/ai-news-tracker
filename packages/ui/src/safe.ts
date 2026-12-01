import type { SafeHtml } from "@tracker/engine";
import { raw } from "hono/html";

import { renderToString } from "./html.ts";
import type { Html } from "./html.ts";

/**
 * Markup built with `html` and this package's components, rendered to `SafeHtml`. Every string
 * interpolated into it was escaped, which is what makes it safe; this is the one way to make
 * `SafeHtml`.
 */
export async function toSafeHtml(markup: Html): Promise<SafeHtml> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand is minted here and only here
  return (await renderToString(markup)) as SafeHtml;
}

/** `SafeHtml` placed back into markup as it is, for the site's layout. */
export function embedSafeHtml(markup: SafeHtml): Html {
  return raw(markup);
}
