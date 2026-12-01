const MAX_LINK_LENGTH = 2048;

/**
 * The form of a link that may be shown to a reader: an absolute http(s) address with no
 * credentials and no control characters, without its fragment, at most 2048 characters. Returns
 * null for anything else. Query strings are kept: rejecting them withheld whole documents in the
 * predecessor, because most source addresses on the open web carry one.
 */
export function publicLink(input: string): string | null {
  const text = input.trim();
  const authority = /^https?:\/\/([^/\\?#]+)/iu.exec(text)?.[1];
  if (authority === undefined || authority.includes("@") || /[\p{Cc}\s]/u.test(text)) return null;
  const url = URL.parse(text);
  if (
    url === null ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== ""
  ) {
    return null;
  }
  const fragment = text.indexOf("#");
  const link = fragment === -1 ? text : text.slice(0, fragment);
  return link.length > MAX_LINK_LENGTH ? null : link;
}

// Chinese and Japanese prose runs straight on after an address with no space, so an address
// written into text ends at whitespace, a quote or angle bracket, a backtick, or CJK or
// full-width punctuation such as "，" and "。". CJK letters do not end it: an IRI path such as
// `/wiki/人工知能` is part of the address.
export const URL_IN_TEXT_SOURCE = String.raw`(?:https?:\/\/|www\.)[^\s<>'"\x60\u3000-\u3002\u3008-\u3011\u3014-\u301f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]+`;
const TRAILING_PUNCTUATION = /[.,;:!?\]}%~*]+$/u;

const count = (text: string, character: string): number => text.split(character).length - 1;

// Sentence punctuation after an address belongs to the sentence, and so does a closing
// parenthesis with no opening one in the address; a balanced pair, as in a Wikipedia title,
// belongs to the address.
export function trimAddress(candidate: string): string {
  let address = candidate.replace(TRAILING_PUNCTUATION, "");
  while (address.endsWith(")") && count(address, ")") > count(address, "(")) {
    address = address.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }
  return address;
}

export interface UrlInText {
  readonly index: number;
  readonly address: string;
}

/** Every http(s) or `www.` address written into a text: where it starts and what it is. */
export function urlsInText(text: string): UrlInText[] {
  return [...text.matchAll(new RegExp(URL_IN_TEXT_SOURCE, "giu"))].map((match) => ({
    index: match.index,
    address: trimAddress(match[0]),
  }));
}
