import { html, raw } from "hono/html";

export { html };

/** A fragment of markup. Every string interpolated into `html` is escaped unless it is one. */
export type Html = ReturnType<typeof html>;

export async function renderToString(markup: Html): Promise<string> {
  return (await markup).toString();
}

/** Markup with nothing in it, for optional parts. */
export const nothing: Html = raw("");
