import { classifyHtml, classifyHtmlPrefix, isAppError, sha256Hex } from "@tracker/kernel";
import type { PageText, PageWall } from "@tracker/kernel";

import { pageMediaFamily, pageMediaType } from "./page-media.ts";
import type { MediaFamily } from "./page-media.ts";
import type { GuardedFetchInit } from "./ports.ts";
import type { BaseContext, ReadContext } from "./source.ts";

export type { MediaFamily } from "./page-media.ts";

export interface LinkedPageLimits {
  readonly bytes: number;
  readonly timeoutMs: number;
  readonly pieceChars: number;
}

/**
 * Why a linked page was or was not read, including where a successful page got its text.
 */
type PageReason = "document" | "noscript" | "pdf" | "github_pdf";
type Stop =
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
  | "pdf_unavailable"
  | "pdf_unreadable"
  | "pdf_deadline"
  | "pdf_viewer_unverified"
  | "shell"
  | "empty";

export type LinkedPageReason = PageReason | Stop;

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
    | { readonly kind: "page"; readonly page: PageText; readonly reason: PageReason }
    | {
        readonly kind: Exclude<LinkedPageKind, "page">;
        readonly page: null;
        readonly reason: Stop;
      }
  );

const ACCEPT = "text/html, application/xhtml+xml, text/plain;q=0.9, text/markdown;q=0.9";
const PDF_MEDIA = "application/pdf";
const RAW_PDF_ACCEPT = "application/pdf, application/octet-stream";
const PDF_BYTES = 5 * 1024 * 1024;
const PDF_TIMEOUT_MS = 10_000;
const RAW_TIMEOUT_MS = 10_000;
// Keep 120 seconds for the deep model and 15 for storage and settlement.
const READ_RESERVE_MS = 135_000;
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
  return head.includes(0) || pdfMagic(head);
}

function pdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 && bytes[3] === 70 && bytes[4] === 45
  );
}

function githubPdfViewer(input: string): boolean {
  const url = URL.parse(input);
  return (
    url?.hostname === "github.com" &&
    (/^\/[^/]+\/[^/]+\/blob\/.+\.pdf$/iu.test(url.pathname) ||
      /^https?:\/\/[^/?#]+\/[^/]+\/[^/]+\/blob\/[^?#]+\.pdf(?:[?#]|$)/iu.test(input))
  );
}

function githubRawPdf(input: string): string | null {
  // Inspect the original path before URL parsing can normalize dot segments.
  const path = /^https:\/\/github\.com(?::443)?(\/[^?#\\\s]+)(?:#.*)?$/iu.exec(input)?.[1];
  if (path === undefined || /[\p{Cc}]/u.test(path)) return null;
  const [, owner = "", repo = "", blob, ref = "", ...file] = path.split("/");
  if (
    !/^[a-z\d][a-z\d-]*$/iu.test(owner) ||
    !/^[a-z\d_.-]+$/iu.test(repo) ||
    repo === "." ||
    repo === ".." ||
    blob !== "blob" ||
    !/^(?:main|master|[a-fA-F\d]{40})$/u.test(ref) ||
    file.length === 0 ||
    !/\.pdf$/iu.test(file.at(-1) ?? "")
  )
    return null;
  try {
    for (const segment of file) {
      const decoded = decodeURIComponent(segment);
      if (decoded === "" || decoded === "." || decoded === ".." || /[/\\\p{Cc}]/u.test(decoded)) {
        return null;
      }
    }
  } catch {
    return null;
  }
  const escapedFile = new URL(input).pathname.split("/").slice(5).join("/");
  return "https://raw.githubusercontent.com/" + [owner, repo, ref, escapedFile].join("/");
}

function hasReadTime(ctx: ReadContext, extraMs: number): boolean {
  return ctx.deadline - ctx.now() > READ_RESERVE_MS + extraMs;
}

function discard(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

function responseStop(response: Response): { kind: "refused" | "gated"; reason: Stop } | null {
  if (response.headers.get("cf-mitigated")?.toLowerCase() === "challenge") {
    return { kind: "gated", reason: "challenge" };
  }
  if (!response.ok) return { kind: "refused", reason: statusReason(response.status) };
  if (response.status === 204) return { kind: "refused", reason: "no_content" };
  if (response.status === 206 || response.headers.has("content-range")) {
    return { kind: "refused", reason: "partial" };
  }
  return null;
}

function completePdf(response: Response, bytes: Uint8Array): boolean {
  const length = response.headers.get("content-length")?.trim() ?? null;
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase() ?? "";
  const encoded = encoding !== "" && encoding !== "identity";
  return (
    (length === null || encoded || (/^\d+$/u.test(length) && Number(length) === bytes.length)) &&
    /[\r\n]%%EOF[\t\n\f\r ]*$/u.test(new TextDecoder().decode(bytes.subarray(-1024)))
  );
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
 * The page a reading links to, as text, or a bounded reason for falling back. A verified
 * GitHub PDF viewer can lead to one additional guarded GET. Only the AI pause escapes the read.
 */
export async function readLinkedPage(
  ctx: ReadContext,
  url: string,
  limits: LinkedPageLimits,
): Promise<LinkedPage> {
  const started = ctx.now();
  let status: number | null = null;
  let family: MediaFamily = "none";
  let bytes = 0;
  let truncated = false;
  let finalUrl = "";
  const pdfBytes = ctx.pdfText !== undefined && hasReadTime(ctx, PDF_TIMEOUT_MS) ? PDF_BYTES : 0;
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
  const read = (page: PageText, reason: PageReason): LinkedPage => ({
    ...measures(),
    kind: "page",
    page,
    reason,
  });
  const onResult: NonNullable<NonNullable<GuardedFetchInit["page"]>["onResult"]> = (info) => {
    finalUrl = info.finalUrl;
    truncated = info.truncated;
    bytes = info.bytes;
  };
  const convert = async (
    response: Response,
    reason: "pdf" | "github_pdf",
    endsAt = Number.POSITIVE_INFINITY,
    rawUrl?: string,
  ): Promise<LinkedPage> => {
    const budgetMs = (): number => Math.min(PDF_TIMEOUT_MS, endsAt - ctx.now());
    if (ctx.pdfText === undefined) {
      discard(response);
      return none("unread", "pdf_unavailable");
    }
    const initialBudget = budgetMs();
    if (initialBudget <= 0 || !hasReadTime(ctx, initialBudget)) {
      discard(response);
      return none("unread", "pdf_deadline");
    }
    const body = new Uint8Array(await response.arrayBuffer());
    bytes = body.byteLength;
    if (rawUrl !== undefined && finalUrl !== new URL(rawUrl).href) {
      return none("failed", "redirect_refused");
    }
    if (bytes > pdfBytes) return none("failed", "too_large");
    if (!pdfMagic(body)) return none("unsupported", "binary");
    family = "pdf";
    if (truncated || !completePdf(response, body)) return none("refused", "partial");
    const timeoutMs = budgetMs();
    if (timeoutMs <= 0 || !hasReadTime(ctx, timeoutMs)) return none("unread", "pdf_deadline");
    let converted: string | null;
    try {
      converted = await ctx.pdfText(body, timeoutMs);
    } catch (error) {
      if (isAppError(error) && error.code === "ai_paused") throw error;
      return none("unread", "pdf_unreadable");
    }
    const text = converted?.trim().slice(0, limits.pieceChars).trimEnd() ?? "";
    if (text === "") return none("unread", "pdf_unreadable");
    return read({ title: null, text }, reason);
  };
  const stop = (response: Response, kind: Exclude<LinkedPageKind, "page">, reason: Stop) => {
    discard(response);
    return none(kind, reason);
  };
  try {
    const viewer = githubPdfViewer(url);
    const raw = viewer ? githubRawPdf(url) : null;
    if (viewer && raw === null) return none("unread", "pdf_viewer_unverified");
    const response = await ctx.fetch(url, {
      headers: { accept: ctx.pdfText === undefined ? ACCEPT : ACCEPT + ", application/pdf" },
      timeoutMs: limits.timeoutMs,
      maxBytes: Math.max(limits.bytes, pdfBytes),
      page: {
        textPrefixBytes: limits.bytes,
        pdfBytes,
        onResult,
      },
    });
    status = response.status;
    const media = pageMediaType(response.headers);
    family = pageMediaFamily(media);
    const stopped = responseStop(response);
    if (stopped !== null) return stop(response, stopped.kind, stopped.reason);
    if (viewer && family !== "html") return stop(response, "unread", "pdf_viewer_unverified");
    if (family === "pdf") {
      if (ctx.pdfText === undefined) return stop(response, "unsupported", "unsupported_type");
      return await convert(response, "pdf");
    }
    if (family !== "html" && family !== "text") {
      return stop(response, "unsupported", "unsupported_type");
    }
    const decoded = await decodePage(response.body, () => truncated);
    bytes = decoded.bytes;
    if (decoded.binary) return none("unsupported", "binary");
    const { text } = decoded;
    if (family === "text") {
      if (githubPdfViewer(finalUrl)) return none("unread", "pdf_viewer_unverified");
      const trimmed = text.trim();
      if (trimmed === "") return none("unread", "empty");
      return read({ title: null, text: trimmed }, "document");
    }
    const html = truncated
      ? classifyHtmlPrefix(text, media === "application/xhtml+xml" ? "xhtml" : "html")
      : classifyHtml(text);
    if (html.kind === "gated") return none("gated", html.wall);
    if (viewer || githubPdfViewer(finalUrl)) {
      if (
        raw === null ||
        truncated ||
        response.status !== 200 ||
        finalUrl.split("#")[0] !== new URL(url).href.split("#")[0]
      ) {
        return none("unread", "pdf_viewer_unverified");
      }
      if (ctx.pdfText === undefined) return none("unread", "pdf_unavailable");
      if (!hasReadTime(ctx, RAW_TIMEOUT_MS + PDF_TIMEOUT_MS)) return none("unread", "pdf_deadline");
      bytes = 0;
      status = null;
      family = "none";
      finalUrl = "";
      const endsAt = ctx.now() + RAW_TIMEOUT_MS + PDF_TIMEOUT_MS;
      const file = await ctx.fetch(raw, {
        headers: { accept: RAW_PDF_ACCEPT },
        redirect: "error",
        timeoutMs: RAW_TIMEOUT_MS,
        maxBytes: pdfBytes,
        page: { textPrefixBytes: 0, pdfBytes, onResult },
      });
      status = file.status;
      const type = pageMediaType(file.headers);
      family = pageMediaFamily(type);
      const rawStop = responseStop(file);
      if (rawStop !== null) return stop(file, rawStop.kind, rawStop.reason);
      if (type !== PDF_MEDIA && type !== "application/octet-stream") {
        return stop(file, "unsupported", "unsupported_type");
      }
      return await convert(file, "github_pdf", endsAt, raw);
    }
    if (html.kind !== "prose") return none("unread", html.kind);
    return read(html.page, html.from);
  } catch (error) {
    const code = isAppError(error) ? error.code : "internal";
    if (code === "ai_paused") throw error;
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
