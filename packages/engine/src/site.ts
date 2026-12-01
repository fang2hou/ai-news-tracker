import { AppError } from "@tracker/kernel";

/** The origin of `siteOrigin`, which must be an http or https URL; any path in it is dropped. */
export function siteOriginOf(siteOrigin: string): string {
  const url = URL.parse(siteOrigin);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new AppError("invalid_config", "siteOrigin must be an http or https origin");
  }
  return url.origin;
}

/**
 * The reader site's page for an entry: `<origin>/e/<id>`. Only the origin of `siteOrigin` is
 * used, so a trailing slash or a path in the configured value cannot move the page.
 */
export function entryUrl(siteOrigin: string, entryId: string): string {
  return `${siteOriginOf(siteOrigin)}/e/${encodeURIComponent(entryId)}`;
}
