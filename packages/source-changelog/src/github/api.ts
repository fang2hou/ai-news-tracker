import type { BaseContext } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const USER_AGENT = "ai-news-tracker";
// A release list with many binary assets runs to megabytes: the Codex list is about 400 kB a
// release.
const MAX_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const DEFAULT_PAUSE_MS = 15 * 60_000;
const MIN_PAUSE_MS = 60_000;
// GitHub's rate limits reset within the hour, so a longer pause is a bad header: asking again
// after an hour costs one request.
const MAX_PAUSE_MS = 60 * 60_000;
// Longer than any ETag GitHub sends; the repository state keeps nothing longer.
export const MAX_ETAG_LENGTH = 512;
// An entity tag (RFC 9110): quoted, optionally weak. `*` is not one, and sent back as
// `if-none-match` it would match every version.
const ENTITY_TAG = /^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/u;
const HOURLY_LIMIT = { anonymous: 60, token: 5000 } as const;
const MAX_REQUESTS_PER_RUN = 300;

/**
 * Thrown when GitHub must not be asked again in this run: it answered with a rate limit (or
 * the remaining allowance fell below the reserve), or this run used its share of requests.
 * Not a failure: the repositories left wait for a later run.
 */
export class GitHubPause extends Error {
  override readonly name = "GitHubPause";
  // Until when GitHub is not asked at all, or null when only this run's share is spent.
  readonly until: number | null;

  constructor(until: number | null) {
    super(until === null ? "This run's GitHub requests are spent" : "GitHub is rate limiting");
    this.until = until;
  }
}

export type ApiResult =
  | { readonly status: 304 }
  | { readonly status: 404 }
  | { readonly status: 200; readonly etag: string | null; readonly body: string };

export interface GitHubApi {
  /**
   * One GET under `/repos/<repo>/`. With `etag`, an unchanged resource answers 304, which costs
   * no rate limit when the request is authenticated. `raw` asks for a file's bytes rather than
   * its JSON description.
   */
  get(
    repo: string,
    path: string,
    options?: { etag?: string | null; raw?: boolean },
  ): Promise<ApiResult>;
  /**
   * Called before a repository is started. Once this run's share is spent, the repository waits
   * for the next run; one already started finishes its few requests, so a repository that needs
   * more than the share still completes.
   */
  begin(): void;
  // The pause the last answer asked for, when the remaining allowance fell below the reserve.
  readonly pausedUntil: number | null;
}

/**
 * How many requests one run may start repositories within: half the hourly limit, spread over
 * the runs in an hour, so the source plans to spend no more than half of what GitHub allows it,
 * however many repositories it watches. Repositories past the share wait for the next run.
 */
export function requestsPerRun(authenticated: boolean, pollEveryMinutes: number): number {
  const hourly = authenticated ? HOURLY_LIMIT.token : HOURLY_LIMIT.anonymous;
  // A run's requests all land within one hour, so a run never takes more than that hour's half.
  const share = (hourly / 2) * Math.min(1, pollEveryMinutes / 60);
  return Math.max(1, Math.min(MAX_REQUESTS_PER_RUN, Math.floor(share)));
}

function header(response: Response, name: string): number | null {
  const value = response.headers.get(name);
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// Digits, not a word such as `Infinity`: only a number written out can overflow.
const DECIMAL = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/iu;

// A time header too large for a number still asks for a long pause, which the cap bounds. One
// that overflows below zero, or is not a number written out, says nothing, so the next header
// decides.
function timeHeader(response: Response, name: string): number | null {
  const value = response.headers.get(name);
  if (value === null || !DECIMAL.test(value)) return null;
  const parsed = Number(value);
  return parsed === Number.NEGATIVE_INFINITY ? null : parsed;
}

function pauseUntil(response: Response, now: number): number {
  const retryAfter = timeHeader(response, "retry-after");
  const reset = timeHeader(response, "x-ratelimit-reset");
  // Whole milliseconds within bounds, so the stored run state always reads back. A delay is
  // rounded before it is added: the epoch has no room left for its fraction.
  const until =
    retryAfter !== null
      ? now + Math.ceil(retryAfter * 1000)
      : reset !== null
        ? Math.ceil(reset * 1000)
        : now + DEFAULT_PAUSE_MS;
  return Math.min(Math.max(until, now + MIN_PAUSE_MS), now + MAX_PAUSE_MS);
}

// An ETag that is not an entity tag, or that the state cannot keep, is no ETag: the next request
// asks unconditionally.
function etagOf(response: Response): string | null {
  const etag = response.headers.get("etag");
  return etag !== null && etag.length <= MAX_ETAG_LENGTH && ENTITY_TAG.test(etag) ? etag : null;
}

// GitHub signals a primary limit with 403 or 429 and `x-ratelimit-remaining: 0`, and a
// secondary limit with `retry-after` or a message that names it.
async function isRateLimited(response: Response): Promise<boolean> {
  if (response.status === 429) return true;
  if (response.status !== 403) return false;
  if (response.headers.has("retry-after") || header(response, "x-ratelimit-remaining") === 0) {
    return true;
  }
  const text = await response.text().catch(() => "");
  return /\bsecondary rate limit\b|\brate limit exceeded\b/iu.test(text);
}

function statusError(repo: string, status: number): AppError {
  const details = { repo, status };
  if (status === 401) {
    return new AppError("unauthorized", `GitHub refused the token for ${repo}`, { details });
  }
  if (status >= 500) {
    return new AppError("upstream_unavailable", `GitHub answered HTTP ${status} for ${repo}`, {
      details,
    });
  }
  return new AppError("upstream_rejected", `GitHub answered HTTP ${status} for ${repo}`, {
    details,
  });
}

/**
 * The REST client for one run. The token, when there is one, goes only into the
 * `authorization` header of requests to the API origin, with redirects refused, so it can
 * neither follow a redirect elsewhere nor reach a log or an error.
 */
export function createGitHubApi(
  ctx: Pick<BaseContext, "fetch" | "now">,
  options: { readonly token: string | null; readonly budget: number },
): GitHubApi {
  let used = 0;
  let pausedUntil: number | null = null;
  return {
    get pausedUntil() {
      return pausedUntil;
    },
    begin() {
      if (pausedUntil !== null) throw new GitHubPause(pausedUntil);
      if (used >= options.budget) throw new GitHubPause(null);
    },
    async get(repo, path, { etag = null, raw = false } = {}) {
      if (pausedUntil !== null) throw new GitHubPause(pausedUntil);
      used += 1;
      const headers: Record<string, string> = {
        accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "user-agent": USER_AGENT,
        "x-github-api-version": API_VERSION,
      };
      if (options.token !== null) headers["authorization"] = `Bearer ${options.token}`;
      // A row stored before ETags were checked may hold one that is not an entity tag.
      if (etag !== null && ENTITY_TAG.test(etag)) headers["if-none-match"] = etag;
      const response = await ctx.fetch(`${API}/repos/${repo}/${path}`, {
        headers,
        timeoutMs: TIMEOUT_MS,
        maxBytes: MAX_BYTES,
        redirect: options.token === null ? "follow" : "error",
      });
      if (await isRateLimited(response)) {
        pausedUntil = pauseUntil(response, ctx.now());
        throw new GitHubPause(pausedUntil);
      }
      const remaining = header(response, "x-ratelimit-remaining");
      const limit = header(response, "x-ratelimit-limit");
      if (remaining !== null && limit !== null && remaining < limit / 4) {
        pausedUntil = pauseUntil(response, ctx.now());
      }
      if (response.status === 304) return { status: 304 };
      if (response.status === 404) return { status: 404 };
      if (response.status !== 200) throw statusError(repo, response.status);
      return { status: 200, etag: etagOf(response), body: await response.text() };
    },
  };
}
