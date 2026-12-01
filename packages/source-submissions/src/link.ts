// What a reader may submit, and the one address it is kept under, from the predecessor's
// `publicPageTarget`, `canonicalPageUrl` and `canonicalItemUrl`. An action cannot resolve a host,
// so a name is checked here and the guarded fetch checks where it resolves when the page is read.

const MAX_URL_LENGTH = 2048;
const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/u;
// Names reserved for a machine, a local network or documentation, which never name a public page.
const RESERVED = /(?:^|\.)(?:localhost|local|internal|home\.arpa|test|invalid|example)$/u;
const X_HOST = /^(?:www\.|mobile\.)?(?:x\.com|twitter\.com)$/u;
const X_STATUS_PATH = /^\/[A-Za-z0-9_]{1,15}\/status(?:es)?\/(\d{1,20})(?:\/|$)/u;

export interface SubmittedLink {
  // The address the entry is keyed by and links to.
  readonly url: string;
  readonly host: string;
  // The status id when the link is an X post.
  readonly xPost: string | null;
}

/** The status id of an X post link, or null for anything else. */
export function xPostId(url: URL): string | null {
  if (!X_HOST.test(url.hostname)) return null;
  return X_STATUS_PATH.exec(url.pathname)?.[1] ?? null;
}

/**
 * The submitted link in the form it is kept under, or null when it is not a public http or https
 * page: a credential-free address on the default port whose host is a dotted name rather than an
 * address, and not a name reserved for local use. The kept form has no fragment, no `utm_*`
 * parameters and its parameters sorted, so two spellings of one page are one entry. An X post is
 * kept by its status alone, so every handle, casing and host it is written with is one entry.
 */
export function submittedLink(input: string): SubmittedLink | null {
  const text = input.trim();
  if (text === "" || text.length > MAX_URL_LENGTH || /[\p{Cc}\s\\]/u.test(text)) return null;
  const url = URL.parse(text);
  if (
    url === null ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    /^[a-z][a-z\d+.-]*:\/\/[^/?#]*@/iu.test(text)
  ) {
    return null;
  }
  const host = url.hostname.replace(/\.$/u, "");
  const topLevel = host.slice(host.lastIndexOf(".") + 1);
  if (!HOSTNAME.test(host) || RESERVED.test(host) || /^\d+$/u.test(topLevel)) return null;
  const post = xPostId(url);
  if (post !== null) return { url: `https://x.com/i/status/${post}`, host: "x.com", xPost: post };
  url.hostname = host;
  url.hash = "";
  // Collected first: deleting while the parameters are iterated would skip the one after.
  const names = Array.from(url.searchParams.keys());
  for (const name of names) {
    if (name.toLowerCase().startsWith("utm_")) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  const kept = url.toString();
  return kept.length > MAX_URL_LENGTH ? null : { url: kept, host, xPost: null };
}
