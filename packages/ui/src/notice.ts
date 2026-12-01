import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

/** A page's heading, with an optional line under it and a smaller one under that. */
export function pageHead(
  title: string,
  lede: Html | string | null = null,
  meta: Html | string | null = null,
): Html {
  return html`<div class="page-head">
    <h1>${title}</h1>
    ${lede === null ? nothing : html`<p class="lede">${lede}</p>`}
    ${meta === null ? nothing : html`<p class="page-meta">${meta}</p>`}
  </div>`;
}

/** A message set apart from the page: `warning` before the content, `empty` in place of it. */
export function notice(message: Html | string, kind: "warning" | "empty"): Html {
  return kind === "empty"
    ? html`<p class="empty">${message}</p>`
    : html`<p class="notice" role="status">${message}</p>`;
}

/**
 * A page's title on the gold shape anchored to the left edge, with an optional icon before it
 * and a line under it.
 */
export function edgeTitle(
  title: string,
  line: Html | string | null = null,
  icon: Html = nothing,
): Html {
  return html`<div class="edge-title on-gold">
    <h1>${icon}<span>${title}</span></h1>
    ${line === null ? nothing : html`<p>${line}</p>`}
  </div>`;
}
