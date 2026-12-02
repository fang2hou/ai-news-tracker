// The one boundary every action request crosses before the action runs, from the predecessor's
// write boundary (pull request 94 of the deleted predecessor repository). The site sends no CORS headers, so a
// page on another site can reach an action only with what a browser sends without asking first:
// a form post in one of the types below. Such a post must carry this site's own `Origin`, which
// browsers set on every form post. A JSON body needs a preflight the site never grants, so a
// client that is not a browser may send one without an `Origin`; one that names another origin is
// still refused, as the Model Context Protocol requires. A request the browser itself marks
// cross-site is refused whatever it carries. The checks read headers only, before any of the body.

// The body of one action request, at most. A form or a protocol message is a few kilobytes.
export const MAX_ACTION_BYTES = 64 * 1024;

// The content types a page on another site can post without a preflight.
const SIMPLE_TYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);

export interface Refusal {
  readonly status: 403 | 413 | 415;
  readonly reason: "cross_site" | "origin" | "content_type" | "too_large";
}

/** The request's media type in lower case, without parameters, or null when it names none. */
export function mediaType(request: Request): string | null {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  return type === undefined || type === "" ? null : type;
}

/** Why the request may not reach the action, from its headers alone, or null when it may. */
export function refuse(
  request: Request,
  rules: { readonly origin: string; readonly accepts: readonly string[] },
): Refusal | null {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return { status: 403, reason: "cross_site" };
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== rules.origin) return { status: 403, reason: "origin" };
  const type = mediaType(request);
  if (type === null || !rules.accepts.includes(type)) {
    return { status: 415, reason: "content_type" };
  }
  if (SIMPLE_TYPES.has(type) && origin === null) return { status: 403, reason: "origin" };
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_ACTION_BYTES) {
    return { status: 413, reason: "too_large" };
  }
  return null;
}

/**
 * The body, read as it streams and cut off past `max` bytes, or null when it was larger. A
 * declared length is not trusted: the bytes are counted as they arrive.
 */
export async function readBounded(
  request: Request,
  max: number = MAX_ACTION_BYTES,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/** The same request with its body already read, so the action reads it as usual. */
export function withBody(request: Request, body: Uint8Array<ArrayBuffer>): Request {
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  return new Request(request.url, {
    method: request.method,
    headers,
    body: body.byteLength === 0 ? null : body,
  });
}
