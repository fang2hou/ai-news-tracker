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

/**
 * Serves canned responses by exact URL and records every call. An unknown URL rejects with an
 * `internal` error naming it, so a missing fixture is never mistaken for an upstream failure.
 */
export function fakeFetch(
  responses: Readonly<Record<string, CannedResponse | AppError>> = {},
): FakeFetch {
  const routes = new Map(Object.entries(responses));
  const calls: FetchCall[] = [];
  const fetch: GuardedFetch = async (url, init) => {
    calls.push({ url, init });
    const canned = routes.get(url);
    if (canned === undefined) throw new AppError("internal", `No canned response for ${url}`);
    if (canned instanceof AppError) throw canned;
    return toResponse(canned);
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
