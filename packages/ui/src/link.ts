import { html } from "./html.ts";
import type { Html } from "./html.ts";

/**
 * An http(s) address without credentials, normalised by the URL parser, or null for anything
 * else. Every link the site shows to a reader goes through here.
 */
export function safeHref(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const url = URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
}

/** The address as a reader recognises it: host and path, without scheme or `www.`. */
export function displayHost(href: string): string {
  return new URL(href).hostname.replace(/^www\./u, "");
}

/**
 * A link a reader can follow: an http(s) address through `safeHref`, opened without a referrer
 * chain, or a path on this site. Anything else is shown as plain text.
 */
export function link(href: string | null | undefined, text: string): Html {
  if (href !== null && href !== undefined && /^\/(?![/\\])/u.test(href)) {
    return html`<a href="${href}">${text}</a>`;
  }
  const external = safeHref(href);
  return external === null
    ? html`${text}`
    : html`<a href="${external}" rel="noopener noreferrer">${text}</a>`;
}
