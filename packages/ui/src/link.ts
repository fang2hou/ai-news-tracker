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
