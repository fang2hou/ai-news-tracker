import { AppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import type { GuardedFetch, GuardedFetchInit } from "../ports.ts";

export interface CannedResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  // A text body, or `json`, which is serialized and sent as `application/json`.
  readonly body?: string;
  readonly json?: Json;
}

export interface FetchCall {
  readonly url: string;
  readonly init: GuardedFetchInit | undefined;
}

export type FakeFetch = GuardedFetch & {
  // Every call, in order, including the ones that failed.
  readonly calls: readonly FetchCall[];
  // Serves `response` for `url` from now on, or rejects with the given error.
  on(url: string, response: CannedResponse | AppError): FakeFetch;
};

function toResponse(canned: CannedResponse): Response {
  const headers = new Headers(canned.headers);
  let body = canned.body ?? null;
  if (canned.json !== undefined) {
    body = JSON.stringify(canned.json);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  }
  return new Response(body, { status: canned.status ?? 200, headers });
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const CREDENTIALS = new Set(["authorization", "cookie", "proxy-authorization"]);
const MAX_HOPS = 5;

// The request a redirect leads to, following the rules on `GuardedFetch`.
function nextHop(
  from: string,
  to: string,
  status: number,
  init: GuardedFetchInit | undefined,
): GuardedFetchInit {
  const method = init?.method?.toUpperCase() ?? "GET";
  const toGet =
    (status === 303 && method !== "HEAD") ||
    ((status === 301 || status === 302) && method === "POST");
  const crossOrigin = new URL(from).origin !== new URL(to).origin;
  const headers = Object.fromEntries(
    Object.entries(init?.headers ?? {}).filter(
      ([name]) => !(crossOrigin && CREDENTIALS.has(name.toLowerCase())),
    ),
  );
  const next: { -readonly [K in keyof GuardedFetchInit]: GuardedFetchInit[K] } = {
    ...init,
    headers,
  };
  if (toGet) {
    next.method = "GET";
    delete next.body;
  }
  return next;
}

/**
 * Serves canned responses by exact URL and records every call. An unknown URL rejects with an
 * `internal` error naming it, so a missing fixture is never mistaken for an upstream failure.
 * A canned redirect is followed, or refused, as `GuardedFetch` describes, and each hop is
 * recorded as a call with the request it made.
 */
export function fakeFetch(
  responses: Readonly<Record<string, CannedResponse | AppError>> = {},
): FakeFetch {
  const routes = new Map(Object.entries(responses));
  const calls: FetchCall[] = [];
  const fetch: GuardedFetch = async (firstUrl, firstInit) => {
    let url = firstUrl;
    let init = firstInit;
    for (let hop = 0; ; hop += 1) {
      calls.push({ url, init });
      const canned = routes.get(url);
      if (canned === undefined) throw new AppError("internal", `No canned response for ${url}`);
      if (canned instanceof AppError) throw canned;
      const response = toResponse(canned);
      const location = response.headers.get("location");
      if (!REDIRECTS.has(response.status) || location === null) return response;
      if (init?.redirect === "error") {
        throw new AppError("upstream_rejected", `Refused a redirect from ${url}`);
      }
      if (hop === MAX_HOPS)
        throw new AppError("upstream_rejected", `Too many redirects from ${firstUrl}`);
      const next = new URL(location, url).href;
      init = nextHop(url, next, response.status, init);
      url = next;
    }
  };
  const fake: FakeFetch = Object.assign(fetch, {
    calls,
    on(url: string, response: CannedResponse | AppError): FakeFetch {
      routes.set(url, response);
      return fake;
    },
  });
  return fake;
}
