import { externalLinkIcon } from "./icons.ts";
import { html } from "./html.ts";
import type { Html } from "./html.ts";
import { safeHref } from "./link.ts";

/**
 * The dark button to a page off the site: its label, and the external-link icon that slides in
 * on hover. An address `safeHref` refuses renders nothing.
 */
export function externalButton(href: string | null | undefined, label: string): Html | null {
  const safe = safeHref(href);
  return safe === null
    ? null
    : html`<a class="button-external" href="${safe}" rel="noopener noreferrer"
        ><span class="button-label">${label}</span>${externalLinkIcon}</a
      >`;
}

/** A rounded link that reads as a button: `primary` is the dark one, otherwise outlined. */
export function pillLink(href: string, label: string, kind: "primary" | "outline"): Html {
  return html`<a class="pill pill-${kind}" href="${href}">${label}</a>`;
}
