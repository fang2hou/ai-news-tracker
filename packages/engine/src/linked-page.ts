import { classifyHtml, classifyHtmlPrefix, isAppError, sha256Hex } from "@tracker/kernel";
import type { PageText, PageWall } from "@tracker/kernel";

import { pageMediaFamily, pageMediaType } from "./page-media.ts";
import type { MediaFamily } from "./page-media.ts";
import type { BaseContext } from "./source.ts";

export type { MediaFamily } from "./page-media.ts";

export interface LinkedPageLimits {
  readonly bytes: number;
  readonly timeoutMs: number;
}

/**
 * Why a linked page was or was not read. `document` and `noscript` say where its text came from;
 * every other reason ends the page's acquisition for this read.
 */
export type LinkedPageReason =
  | "document"
  | "noscript"
  | "address_blocked"
  | "redirect_refused"
  | "timeout"
  | "too_large"
  | "unavailable"
  | "failed"
  | PageWall
  | "rate_limited"
  | "denied"
  | "http_error"
  | "no_content"
  | "partial"
  | "unsupported_type"
  | "binary"
  | "shell"
  | "empty";

type Stop = Exclude<LinkedPageReason, "document" | "noscript">;

export type LinkedPageKind = "page" | "failed" | "gated" | "refused" | "unsupported" | "unread";

interface Measures {
  // The final response's status, or null when there was none.
  readonly status: number | null;
  readonly mediaFamily: MediaFamily;
  // Bytes of the body read, 0 when it was not read.
  readonly bytes: number;
  readonly truncated: boolean;
  readonly elapsedMs: number;
}

export type LinkedPage = Measures &
  (
    | { readonly kind: "page"; readonly page: PageText; readonly reason: "document" | "noscript" }
    | {
        readonly kind: Exclude<LinkedPageKind, "page">;
        readonly page: null;
        readonly reason: Stop;
      }
  );

const ACCEPT = "text/html, application/xhtml+xml, text/plain;q=0.9, text/markdown;q=0.9";
const DENIED = new Set([401, 403, 407, 451]);
// Enough of the body to tell text from a binary file served under a text type.
const SNIFF_BYTES = 1024;

const FAILURES: Readonly<Record<string, Stop>> = {
  address_blocked: "address_blocked",
  upstream_rejected: "redirect_refused",
  timeout: "timeout",
  response_too_large: "too_large",
  upstream_unavailable: "unavailable",
};

function binary(head: Uint8Array): boolean {
  return head.includes(0) || new TextDecoder().decode(head.subarray(0, 5)) === "%PDF-";
}

// UTF-8 reserves ED A0..BF for surrogate code units. The decoder emits one replacement per
// invalid byte there, so strip only that tail and preserve valid U+FFFD in the document.
function trailingSurrogateBytes(tail: Uint8Array): number {
  const [first = 0, second = 0, last = 0] = tail;
  if (first === 0xed && second >= 0xa0 && second <= 0xbf && last >= 0x80 && last <= 0xbf) {
    return 3;
  }
  return second === 0xed && last >= 0xa0 && last <= 0xbf ? 2 : 0;
}

async function decodePage(
  body: ReadableStream<Uint8Array> | null,
  isTruncated: () => boolean,
): Promise<{ text: string; bytes: number; binary: boolean }> {
  const decoder = new TextDecoder();
  const head = new Uint8Array(SNIFF_BYTES);
  const tail = new Uint8Array(3);
  let bytes = 0;
  let text = "";
  if (body !== null) {
    for await (const chunk of body) {
      if (bytes < head.length) head.set(chunk.subarray(0, head.length - bytes), bytes);
      const suffix = chunk.subarray(-tail.length);
      tail.copyWithin(0, suffix.length);
      tail.set(suffix, tail.length - suffix.length);
      bytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
  }
  // A prefix can end in the middle of a UTF-8 sequence. Flushing would emit a replacement.
  if (!isTruncated()) text += decoder.decode();
  else text = text.slice(0, text.length - trailingSurrogateBytes(tail));
  return { text, bytes, binary: binary(head.subarray(0, bytes)) };
}

function statusReason(status: number): "rate_limited" | "denied" | "http_error" {
  if (status === 429) return "rate_limited";
  return DENIED.has(status) ? "denied" : "http_error";
}

/**
 * The page a reading links to, as text, or why it cannot be read. One guarded GET within the
 * byte and time limits; nothing is retried. It stops, with no page, on a refused address or
 * redirect, a timeout, an oversized non-text body, a transport failure, a challenge marked by
 * `cf-mitigated: challenge` or recognized in the markup (even on a 200), any final status
 * outside 2xx, a 204 or 206, a type that is not HTML or text, a binary body under a text type,
 * and HTML that is an application shell or has no text. HTML is classified by `classifyHtml`
 * before any of its text is used. Oversized text may yield a prefix. It never throws: a failure
 * is a reason, logged by the caller.
 */
export async function readLinkedPage(
  ctx: BaseContext,
  url: string,
  limits: LinkedPageLimits,
): Promise<LinkedPage> {
  const started = ctx.now();
  let status: number | null = null;
  let family: MediaFamily = "none";
  let bytes = 0;
  let truncated = false;
  const measures = (): Measures => ({
    status,
    mediaFamily: family,
    bytes,
    truncated,
    elapsedMs: ctx.now() - started,
  });
  const none = (kind: Exclude<LinkedPageKind, "page">, reason: Stop): LinkedPage => ({
    ...measures(),
    kind,
    page: null,
    reason,
  });
  const read = (page: PageText, reason: "document" | "noscript"): LinkedPage => ({
    ...measures(),
    kind: "page",
    page,
    reason,
  });
  try {
    const response = await ctx.fetch(url, {
      headers: { accept: ACCEPT },
      timeoutMs: limits.timeoutMs,
      maxBytes: limits.bytes,
      page: {
        textPrefixBytes: limits.bytes,
        pdfBytes: 0,
        onResult: (info) => {
          truncated = info.truncated;
          bytes = info.bytes;
        },
      },
    });
    status = response.status;
    const media = pageMediaType(response.headers);
    family = pageMediaFamily(media);
    const discard = (): void => {
      // An unread body must not hold up the fallback while upstream cancellation settles.
      void response.body?.cancel().catch(() => undefined);
    };
    if (response.headers.get("cf-mitigated")?.toLowerCase() === "challenge") {
      discard();
      return none("gated", "challenge");
    }
    if (!response.ok) {
      discard();
      return none("refused", statusReason(response.status));
    }
    if (response.status === 204 || response.status === 206) {
      discard();
      return none("refused", response.status === 204 ? "no_content" : "partial");
    }
    if (family !== "html" && family !== "text") {
      discard();
      return none("unsupported", "unsupported_type");
    }
    const decoded = await decodePage(response.body, () => truncated);
    bytes = decoded.bytes;
    if (decoded.binary) return none("unsupported", "binary");
    const { text } = decoded;
    if (family === "text") {
      const trimmed = text.trim();
      if (trimmed === "") return none("unread", "empty");
      return read({ title: null, text: trimmed }, "document");
    }
    const html = truncated
      ? classifyHtmlPrefix(text, media === "application/xhtml+xml" ? "xhtml" : "html")
      : classifyHtml(text);
    if (html.kind === "gated") return none("gated", html.wall);
    if (html.kind !== "prose") return none("unread", html.kind);
    return read(html.page, html.from);
  } catch (error) {
    const code = isAppError(error) ? error.code : "internal";
    return none("failed", FAILURES[code] ?? "failed");
  }
}

// What a reading fell back to when the linked page gave it no piece, for the log.
export type LinkedPageFallback = "none" | "post_text" | "note" | "discussion" | "nothing";

/**
 * Logs one `linked_page.read` record for one linked page attempt, before the reading is judged:
 * a digest of the URL rather than the URL, the outcome's kind, reason, status class, media
 * family, sizes and time, whether its text became the reading's piece, and what the reading fell
 * back to otherwise. Never the body, the URL or its query.
 */
export async function logLinkedPage(
  ctx: BaseContext,
  url: string,
  result: LinkedPage,
  reading: {
    readonly revision: number;
    readonly pieceUsed: boolean;
    readonly fallback: LinkedPageFallback;
  },
): Promise<void> {
  ctx.log.info("linked_page.read", {
    revision: reading.revision,
    urlSha256: await sha256Hex(url),
    stage: result.kind,
    reason: result.reason,
    statusClass: result.status === null ? "none" : `${Math.floor(result.status / 100)}xx`,
    status: result.status,
    mediaFamily: result.mediaFamily,
    bytes: result.bytes,
    chars: result.page?.text.length ?? 0,
    truncated: result.truncated,
    elapsedMs: result.elapsedMs,
    pieceUsed: reading.pieceUsed,
    fallback: reading.fallback,
  });
}
