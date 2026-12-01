const TRACKING_PARAMETER = /^utm_/iu;

/**
 * The address two submissions of one page share: host in lower case, no fragment, no `utm_*`
 * parameters, the rest sorted. Null for anything that is not http(s).
 */
export function canonicalUrl(input: string): string | null {
  const url = URL.parse(input);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  const kept = [...url.searchParams].filter(([name]) => !TRACKING_PARAMETER.test(name));
  kept.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1));
  const search = new URLSearchParams(kept).toString();
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
  return `${url.protocol}//${url.host.toLowerCase()}${path}${search === "" ? "" : `?${search}`}`;
}
