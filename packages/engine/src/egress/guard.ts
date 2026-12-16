import { AppError, isAppError } from "@tracker/kernel";

import { pageMediaFamily, pageMediaType } from "../page-media.ts";
import type { GuardedFetch, GuardedFetchInit } from "../ports.ts";
import { isPublicAddress, literalAddress } from "./address.ts";

/** Every address a hostname resolves to, A and AAAA together. */
export type Resolver = (hostname: string, signal: AbortSignal) => Promise<readonly string[]>;

export type Transport = typeof globalThis.fetch;

export interface EgressOptions {
  // The platform's own fetch. It is only ever called with `redirect: "manual"`.
  readonly transport: Transport;
  // How the platform resolves a hostname. Every address it returns must be public.
  readonly resolve: Resolver;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
}

export const EGRESS_DEFAULTS = {
  timeoutMs: 30_000,
  maxBytes: 10 * 1024 * 1024,
  maxRedirects: 5,
} as const;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const CREDENTIALS = new Set(["authorization", "cookie", "proxy-authorization"]);

interface Hop {
  readonly url: URL;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

// Settles with `work`, or rejects with the signal's reason as soon as it aborts, so that a
// transport or resolver that ignores the signal still cannot outlive the timeout.
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function target(href: string): URL {
  const url = URL.parse(href);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new AppError("address_blocked", "Only http and https URLs may be fetched", {
      details: { url: href },
    });
  }
  return url;
}

async function assertPublic(url: URL, resolve: Resolver, signal: AbortSignal): Promise<void> {
  const host = url.hostname;
  const literal = literalAddress(host);
  const blocked = (address: string | null): AppError =>
    new AppError("address_blocked", `Refused a request to a non-public address: ${host}`, {
      details: { host, ...(address === null ? {} : { address }) },
    });
  if (literal !== null) {
    if (!isPublicAddress(literal)) throw blocked(literal);
    return;
  }
  if (host === "localhost" || host.endsWith(".localhost")) throw blocked(null);
  const addresses = await abortable(resolve(host, signal), signal);
  if (addresses.length === 0) {
    throw new AppError("upstream_unavailable", `The host has no address: ${host}`, {
      details: { host },
    });
  }
  const refused = addresses.find((address) => !isPublicAddress(address));
  if (refused !== undefined) throw blocked(refused);
}

function nextHop(hop: Hop, status: number, location: string): Hop {
  const resolved = URL.parse(location, hop.url);
  if (resolved === null) {
    throw new AppError("upstream_rejected", "A redirect has an invalid Location", {
      details: { from: hop.url.href },
    });
  }
  const url = target(resolved.href);
  const toGet =
    (status === 303 && hop.method !== "HEAD") ||
    ((status === 301 || status === 302) && hop.method === "POST");
  const crossOrigin = url.origin !== hop.url.origin;
  const headers = Object.fromEntries(
    Object.entries(hop.headers).filter(
      ([name]) => !(crossOrigin && CREDENTIALS.has(name.toLowerCase())),
    ),
  );
  return toGet
    ? { url, method: "GET", headers, body: undefined }
    : { url, method: hop.method, headers, body: hop.body };
}

interface PageBody {
  readonly overflow: "prefix" | "reject";
  readonly complete: (bytes: number, truncated: boolean) => void;
}

function sizeError(maxBytes: number): AppError {
  return new AppError("response_too_large", `The response is larger than ${maxBytes} bytes`, {
    details: { maxBytes },
  });
}

// Reads the body through a byte counter, so the cap and the timeout hold however the caller
// consumes it.
function limited(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  page?: PageBody,
): Response {
  const source = response.body;
  if (source === null) {
    page?.complete(0, false);
    return response;
  }
  const reader = source.getReader();
  let delivered = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (page !== undefined) signal.throwIfAborted();
        const chunk = await abortable(reader.read(), signal);
        if (chunk.done) {
          page?.complete(delivered, false);
          controller.close();
          return;
        }
        const remaining = maxBytes - delivered;
        if (chunk.value.byteLength > remaining) {
          if (page?.overflow !== "prefix") throw sizeError(maxBytes);
          if (remaining > 0) controller.enqueue(chunk.value.slice(0, remaining));
          page.complete(maxBytes, true);
          controller.close();
          // A stalled upstream cancellation must not delay the recovered prefix.
          void reader.cancel().catch(() => undefined);
          return;
        }
        delivered += chunk.value.byteLength;
        controller.enqueue(chunk.value);
      } catch (error) {
        void reader.cancel().catch(() => undefined);
        controller.error(failure(error, signal));
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  const headers = new Headers(response.headers);
  if (page?.overflow === "prefix") {
    headers.delete("content-length");
    headers.delete("content-encoding");
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function failure(error: unknown, signal: AbortSignal): AppError {
  if (isAppError(error)) return error;
  if (signal.aborted) {
    return new AppError("timeout", "The request timed out", { cause: error });
  }
  return new AppError("upstream_unavailable", "The request failed", { cause: error });
}

function tooLarge(response: Response, maxBytes: number): boolean {
  const length = Number(response.headers.get("content-length") ?? Number.NaN);
  return Number.isFinite(length) && length > maxBytes;
}

function withoutBody(response: Response): Response {
  // An unsupported or gated body must not delay classification while upstream cancels.
  void response.body?.cancel().catch(() => undefined);
  return new Response(null, response);
}

function finalResponse(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  page?: PageBody,
): Response {
  if (page?.overflow !== "prefix" && tooLarge(response, maxBytes)) {
    void response.body?.cancel().catch(() => undefined);
    throw sizeError(maxBytes);
  }
  return limited(response, maxBytes, signal, page);
}

function pageResponse(
  response: Response,
  url: string,
  page: NonNullable<GuardedFetchInit["page"]>,
  maxBytes: number,
  signal: AbortSignal,
): Response {
  const family = pageMediaFamily(pageMediaType(response.headers));
  if (family === "pdf" && page.pdfBytes === 0) {
    const empty = withoutBody(response);
    page.onResult?.({ finalUrl: url, truncated: false, bytes: 0 });
    return empty;
  }
  const prefix = response.ok && response.status !== 206 && (family === "text" || family === "html");
  const pageBytes = prefix ? page.textPrefixBytes : family === "pdf" ? page.pdfBytes : maxBytes;
  return finalResponse(response, Math.min(maxBytes, pageBytes), signal, {
    overflow: prefix ? "prefix" : "reject",
    complete: (bytes, truncated) => page.onResult?.({ finalUrl: url, truncated, bytes }),
  });
}

/**
 * `GuardedFetch` over a platform's transport and resolver. Every hop's host is resolved first
 * and refused unless all of its addresses are public; the request then goes out by hostname
 * through the transport. Redirects are followed by hand, one checked hop at a time.
 */
export function guardedFetch(options: EgressOptions): GuardedFetch {
  const { transport, resolve } = options;
  const maxRedirects = options.maxRedirects ?? EGRESS_DEFAULTS.maxRedirects;

  return async (url: string, init: GuardedFetchInit = {}) => {
    const maxBytes = init.maxBytes ?? options.maxBytes ?? EGRESS_DEFAULTS.maxBytes;
    const timeoutMs = init.timeoutMs ?? options.timeoutMs ?? EGRESS_DEFAULTS.timeoutMs;
    const signal = AbortSignal.timeout(timeoutMs);
    let hop: Hop = {
      url: target(url),
      method: (init.method ?? "GET").toUpperCase(),
      headers: init.headers ?? {},
      body: init.body,
    };
    const page = init.page;
    if (page !== undefined) {
      if (hop.method !== "GET") {
        throw new AppError("upstream_rejected", "Page mode requires a GET request");
      }
      if (
        ![maxBytes, page.textPrefixBytes, page.pdfBytes].every(
          (cap) => Number.isSafeInteger(cap) && cap >= 0,
        )
      ) {
        throw new AppError("invalid_config", "Page byte limits must be nonnegative integers");
      }
    }
    try {
      for (let redirects = 0; ; redirects += 1) {
        await assertPublic(hop.url, resolve, signal);
        const response = await abortable(
          transport(hop.url.href, {
            method: hop.method,
            headers: hop.headers,
            ...(hop.body === undefined ? {} : { body: hop.body }),
            redirect: "manual",
            signal,
          }),
          signal,
        );
        const finalUrl = hop.url.href;
        if (
          page !== undefined &&
          response.headers.get("cf-mitigated")?.toLowerCase() === "challenge"
        ) {
          const empty = withoutBody(response);
          page.onResult?.({ finalUrl, truncated: false, bytes: 0 });
          return empty;
        }
        const location = response.headers.get("location");
        if (!REDIRECTS.has(response.status) || location === null) {
          return page === undefined
            ? finalResponse(response, maxBytes, signal)
            : pageResponse(response, finalUrl, page, maxBytes, signal);
        }
        void response.body?.cancel().catch(() => undefined);
        if (init.redirect === "error") {
          throw new AppError("upstream_rejected", "Refused to follow a redirect", {
            details: { from: hop.url.href, status: response.status },
          });
        }
        if (redirects === maxRedirects) {
          throw new AppError("upstream_rejected", `More than ${maxRedirects} redirects`, {
            details: { url },
          });
        }
        hop = nextHop(hop, response.status, location);
      }
    } catch (error) {
      throw failure(error, signal);
    }
  };
}
