import { html } from "./html.ts";
import type { Html } from "./html.ts";
import { safeHref } from "./link.ts";

/**
 * Where a reading button goes: `inside` is the entry's own page on the site, `original` the
 * source, `original-strong` the source as the page's main way out, `discussion` where it is
 * discussed.
 */
export type ReadKind = "inside" | "original" | "original-strong" | "discussion";

// With a short label, the button carries both; a narrow layout that asks for it shows the short
// one, and the hidden one is out of the accessibility tree.
function buttonLabel(label: string, short: string | undefined): Html | string {
  return short === undefined
    ? label
    : html`<span class="read-long">${label}</span><span class="read-short">${short}</span>`;
}

/**
 * A rounded button to read an entry. An `inside` address is a path on this site; any other goes
 * through `safeHref` and opens without a referrer chain, and one it refuses renders nothing.
 */
export function readButton(
  href: string | null | undefined,
  label: string,
  kind: ReadKind,
  short?: string,
): Html | null {
  const text = buttonLabel(label, short);
  if (kind === "inside") {
    return href !== null && href !== undefined && /^\/(?![/\\])/u.test(href)
      ? html`<a class="read read-${kind}" href="${href}">${text}</a>`
      : null;
  }
  const safe = safeHref(href);
  return safe === null
    ? null
    : html`<a class="read read-${kind}" href="${safe}" rel="noopener noreferrer">${text}</a>`;
}

/** A rounded link that reads as a button: `primary` is the dark one, otherwise outlined. */
export function pillLink(href: string, label: string, kind: "primary" | "outline"): Html {
  return html`<a class="pill pill-${kind}" href="${href}">${label}</a>`;
}
