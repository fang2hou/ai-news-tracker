import { AppError } from "@tracker/kernel";

/** Where the reader site is served: an origin, and the path the site is mounted under. */
export interface SiteAddress {
  // Scheme, host and port only, such as `https://news.example.com`.
  readonly origin: string;
  // "" when the site is at the root of the origin, or the mount path without a trailing slash,
  // such as `/news`.
  readonly base: string;
}

// Plain segments only, so a base never needs escaping and never holds a dot segment.
const BASE = /^(?:\/[A-Za-z0-9][A-Za-z0-9_~.-]*)*$/u;

function invalid(message: string): AppError {
  return new AppError("invalid_config", message);
}

/**
 * The address a deployment's `siteOrigin` names: an http or https origin, optionally followed by
 * the path the site is mounted under, such as `https://example.org/news`. A trailing slash
 * changes nothing. A query, a fragment, credentials or a segment that is not plain are refused.
 */
export function siteAddress(siteOrigin: string): SiteAddress {
  const url = URL.parse(siteOrigin);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw invalid("siteOrigin must be an http or https URL");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw invalid("siteOrigin may carry an origin and a path, nothing else");
  }
  const base = url.pathname.replace(/\/+$/u, "");
  if (!BASE.test(base)) {
    throw invalid("The path in siteOrigin must be plain segments");
  }
  return { origin: url.origin, base };
}

/**
 * The path a browser requests for `path` on the site, such as `/e/<id>`: `path` under the base.
 * Files a deployment serves itself, such as fonts and icons, keep the paths it gives them.
 */
export function sitePath(address: SiteAddress, path: string): string {
  if (!path.startsWith("/")) throw new AppError("internal", "A site path starts with a slash");
  return `${address.base}${path}`;
}

/** The absolute URL of `path` on the site. */
export function siteUrl(address: SiteAddress, path: string): string {
  return `${address.origin}${sitePath(address, path)}`;
}

/**
 * The absolute URL of a file the deployment serves itself, such as a source icon. Such files keep
 * the root path the deployment gives them, so the base is not added.
 */
export function assetUrl(siteOrigin: string, path: string): string {
  if (!path.startsWith("/")) throw new AppError("internal", "An asset path starts with a slash");
  return `${siteAddress(siteOrigin).origin}${path}`;
}

/** The path of an entry's page on the reader site, before the base: `/e/<id>`. */
export function entryPath(entryId: string): string {
  return `/e/${encodeURIComponent(entryId)}`;
}

/** The reader site's page for an entry: `<origin><base>/e/<id>`. */
export function entryUrl(siteOrigin: string, entryId: string): string {
  return siteUrl(siteAddress(siteOrigin), entryPath(entryId));
}

/**
 * The path of a digest's archive, or of one of its issues, before the base: `/d/<digest>` or
 * `/d/<digest>/<period>`.
 */
export function issuePath(digest: string, period?: string): string {
  const archive = `/d/${encodeURIComponent(digest)}`;
  return period === undefined ? archive : `${archive}/${encodeURIComponent(period)}`;
}
