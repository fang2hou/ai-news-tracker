import { identitySchema, issuePath, periodKeySchema, siteAddress, sitePath } from "@tracker/engine";
import type {
  ActionContext,
  Digest,
  EngineStore,
  Identity,
  LocaleId,
  LocalePack,
  SiteFactory,
  SiteHandler,
  Source,
} from "@tracker/engine";
import { AppError, isAppError, sha256Hex } from "@tracker/kernel";
import type { Clock, Logger } from "@tracker/kernel";
import { formatDateTime } from "@tracker/locale";
import type { Pack } from "@tracker/locale";
import { fontFaces, renderToString, script, stylesheet } from "@tracker/ui";
import type { Html } from "@tracker/ui";

import type { PageContext } from "./context.ts";
import { CACHE, SECURITY_HEADERS } from "./headers.ts";
import { archivePage, findDigest, findIssue, issuePage } from "./pages/digest.ts";
import { entryPage, findListed } from "./pages/entry.ts";
import { errorPage } from "./pages/error.ts";
import { SOURCE_PAGE_PATH, mountSourcePages, sourcePage } from "./pages/source.ts";
import type { MountedAction, PageDeps, StateReader } from "./pages/source.ts";
import { statusPage } from "./pages/status.ts";
import { timelinePage } from "./pages/timeline.ts";
import { readBounded, refuse, withBody } from "./write-boundary.ts";

export interface SiteOptions {
  readonly store: EngineStore;
  // The deployment's pack: its copy, and through `id` the page language and date formats.
  readonly locale: LocalePack;
  // Where the site is served, such as `https://news.example.org`. Canonical and Open Graph
  // URLs are built from it. A path after the origin, such as `https://example.org/news`, is the
  // base the site is mounted under: it answers only below it, and every link it writes is under
  // it. Files the deployment serves (`ASSETS`, fonts, source icons) keep their own paths.
  readonly siteOrigin: string;
  readonly clock: Clock;
  // The IANA zone that absolute times are shown in.
  readonly timeZone?: string;
  readonly logger?: Logger;
  // The deployment's sources. Each page a source mounts is served at /s/<source>/<page>.
  // oxlint-disable-next-line typescript/no-explicit-any -- sources with different Facts and Judgment share no other type; a page uses neither
  readonly sources?: readonly Source<any, any>[];
  // The deployment's digests. Each has an archive at /d/<digest> and its issues below it, and a
  // place in the navigation after the timeline.
  readonly digests?: readonly Digest[];
  // Reads one source's private state. Required when a source mounts a page or a panel.
  readonly state?: (source: string) => StateReader;
  // Who sent a request, when the platform can tell. Absent: nobody is ever identified.
  readonly identify?: (request: Request) => Promise<Identity | null>;
  // The context one request to a source's action runs with: the engine's `actionContext`.
  // Required when a source declares an action.
  readonly actions?: (source: string, identity: Identity | null) => ActionContext;
}

const ENTRY_PATH = /^\/e\/([0-9a-f]{64})$/u;
const DIGEST_PATH = /^\/d\/([a-z][a-z0-9-]*)(?:\/([^/]+))?$/u;
const STYLESHEET_PATH = /^\/assets\/site\.[0-9a-f]{16}\.css$/u;
const SCRIPT_PATH = /^\/assets\/site\.[0-9a-f]{16}\.js$/u;
const CURSOR_LIMIT = 512;
const HTML_TYPE = "text/html; charset=utf-8";

// A last resort that needs no rendering, for when even the error page fails.
const BARE_FAILURE = "<!doctype html><title>Error</title><h1>Error</h1>";

class NotFound extends Error {}

function checkTimeZone(locale: LocaleId, timeZone: string): void {
  try {
    formatDateTime(locale, 0, timeZone);
  } catch (error) {
    throw new AppError("invalid_config", `Unknown time zone "${timeZone}".`, { cause: error });
  }
}

// The same pack seen through the catalog's keys, so every key the site asks for is checked.
function typedPack(locale: LocalePack): Pack {
  return {
    id: locale.id,
    writingRules: locale.writingRules,
    label: (key, vars) => locale.label(key, vars),
  };
}

async function htmlResponse(markup: Html, status: number, cache: string): Promise<Response> {
  return new Response(await renderToString(markup), {
    status,
    headers: { "content-type": HTML_TYPE, "cache-control": cache },
  });
}

function bare(status: number, headers: Readonly<Record<string, string>> = {}): Response {
  return new Response(null, { status, headers: { "cache-control": CACHE.failure, ...headers } });
}

function describe(error: unknown): { readonly code: string; readonly message: string } {
  return {
    code: isAppError(error) ? error.code : "unexpected",
    message: error instanceof Error ? error.message : String(error),
  };
}

function withSecurity(response: Response, head: boolean): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return new Response(head ? null : response.body, { status: response.status, headers });
}

/**
 * The reader site as one web-standard handler: server-rendered HTML for the timeline, entry
 * pages, the status page and the pages sources mount, plus the stylesheet and the script. Every response
 * carries the security headers.
 */
export function createSite(options: SiteOptions): SiteHandler {
  const { store, clock, logger } = options;
  const address = siteAddress(options.siteOrigin);
  const { origin, base } = address;
  const at = (path: string): string => sitePath(address, path);
  const timeZone = options.timeZone ?? "UTC";
  checkTimeZone(options.locale.id, timeZone);
  const copy = typedPack(options.locale);
  const sources = options.sources ?? [];
  const digests = options.digests ?? [];
  const digestNav = digests.map((digest) => ({
    href: issuePath(digest.id),
    label: digest.title[options.locale.id],
  }));
  const mounted = mountSourcePages(sources, options.locale.id);
  const hasPages = mounted.byPath.size > 0;
  const state = options.state;
  const actionContext = options.actions;
  if (mounted.actions.size > 0 && actionContext === undefined) {
    throw new AppError(
      "invalid_config",
      "A source declares an action, so the site needs `actions`.",
    );
  }
  if (
    (hasPages || sources.some((one) => one.panels?.timeline !== undefined)) &&
    state === undefined
  ) {
    throw new AppError(
      "invalid_config",
      "A source mounts a page or a panel, so the site needs `state`.",
    );
  }
  const pageDeps: PageDeps | null =
    state === undefined
      ? null
      : {
          store,
          state,
          locale: options.locale,
          timeZone,
          now: () => clock.now(),
          logger,
          sitePath: at,
        };
  const css = `${fontFaces(options.locale.id)}${stylesheet}`;
  const stylesheetPath = sha256Hex(css).then((hash) => `/assets/site.${hash.slice(0, 16)}.css`);
  const scriptPath = sha256Hex(script).then((hash) => `/assets/site.${hash.slice(0, 16)}.js`);

  async function context(): Promise<PageContext> {
    return {
      pack: copy,
      origin,
      sitePath: at,
      stylesheet: at(await stylesheetPath),
      script: at(await scriptPath),
      now: clock.now(),
      timeZone,
      digestNav,
      sourceNav: mounted.nav,
    };
  }

  // An identity the platform gave that does not parse is treated as none, as is a failure to
  // identify: nobody gains what an identity grants by accident.
  async function identityOf(request: Request): Promise<Identity | null> {
    if (options.identify === undefined) return null;
    try {
      const found = await options.identify(request);
      if (found === null) return null;
      const parsed = identitySchema.safeParse(found);
      if (parsed.success) return parsed.data;
      logger?.warn("site.identity_invalid");
    } catch (error) {
      logger?.error("site.identify_failed", describe(error));
    }
    return null;
  }

  async function act(found: MountedAction, request: Request): Promise<Response> {
    const refusal = refuse(request, { origin, accepts: found.action.accepts });
    if (refusal !== null) {
      logger?.info("site.action_refused", { path: found.path, reason: refusal.reason });
      return bare(refusal.status);
    }
    const body = await readBounded(request);
    if (body === null) {
      logger?.info("site.action_refused", { path: found.path, reason: "too_large" });
      return bare(413);
    }
    const identity = await identityOf(request);
    try {
      const ctx = actionContext?.(found.source, identity);
      if (ctx === undefined) throw new AppError("internal", "No action context");
      const response = await found.action.handle(ctx, withBody(request, body));
      const headers = new Headers(response.headers);
      headers.set("cache-control", CACHE.personal);
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      logger?.error("site.action_failed", { path: found.path, ...describe(error) });
      return bare(500);
    }
  }

  // The path the site routes on, with the base taken off, or null for a request outside it.
  function within(pathname: string): string | null {
    if (base === "") return pathname;
    return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
  }

  async function route(pathname: string, url: URL, request: Request): Promise<Response> {
    if (STYLESHEET_PATH.test(pathname)) {
      // A page cached before a deploy still names the previous hash. It gets the current
      // stylesheet, cached only briefly, instead of rendering unstyled.
      const current = pathname === (await stylesheetPath);
      return new Response(css, {
        headers: {
          "content-type": "text/css; charset=utf-8",
          "cache-control": current ? CACHE.asset : CACHE.staleAsset,
        },
      });
    }
    if (SCRIPT_PATH.test(pathname)) {
      const current = pathname === (await scriptPath);
      return new Response(script, {
        headers: {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": current ? CACHE.asset : CACHE.staleAsset,
        },
      });
    }
    const ctx = await context();
    if (pathname === "/") {
      const cursor = url.searchParams.get("cursor") ?? undefined;
      if (cursor !== undefined && (cursor === "" || cursor.length > CURSOR_LIMIT)) {
        throw new NotFound();
      }
      const source = url.searchParams.get("source") ?? undefined;
      if (source !== undefined && !sources.some((one) => one.id === source)) throw new NotFound();
      const query = {
        ...(cursor === undefined ? {} : { cursor }),
        ...(source === undefined ? {} : { source }),
      };
      try {
        return await htmlResponse(
          await timelinePage(ctx, { store, sources, pageDeps }, query),
          200,
          CACHE.page,
        );
      } catch (error) {
        // A cursor the store cannot read came from outside, not from a page we rendered.
        if (cursor !== undefined && isAppError(error) && error.code === "invalid_data") {
          throw new NotFound();
        }
        throw error;
      }
    }
    if (pathname === "/status") {
      return htmlResponse(await statusPage(ctx, store), 200, CACHE.page);
    }
    if (SOURCE_PAGE_PATH.test(pathname)) {
      const found = mounted.byPath.get(pathname);
      if (hasPages && pageDeps !== null && found !== undefined) {
        const identity = await identityOf(request);
        return htmlResponse(
          await sourcePage(ctx, pageDeps, found, { url, identity }),
          200,
          identity === null ? CACHE.page : CACHE.personal,
        );
      }
      if (mounted.actions.has(pathname)) return bare(405, { allow: "POST" });
      throw new NotFound();
    }
    const digestPath = DIGEST_PATH.exec(pathname);
    if (digestPath !== null) {
      const digest = findDigest({ store, digests }, digestPath[1] ?? "");
      if (digest === null) throw new NotFound();
      const period = digestPath[2];
      if (period === undefined) {
        const before = url.searchParams.get("before") ?? undefined;
        if (before !== undefined && !periodKeySchema.safeParse(before).success) {
          throw new NotFound();
        }
        return htmlResponse(
          await archivePage(ctx, { store, digests }, digest, before),
          200,
          CACHE.page,
        );
      }
      if (!periodKeySchema.safeParse(period).success) throw new NotFound();
      const issue = await findIssue(ctx, { store, digests }, digest, period);
      if (issue === null) throw new NotFound();
      return htmlResponse(issuePage(ctx, digest, issue), 200, CACHE.page);
    }
    const id = ENTRY_PATH.exec(pathname)?.[1];
    if (id !== undefined) {
      const listed = await findListed(store, id);
      if (listed === null) throw new NotFound();
      return htmlResponse(entryPage(ctx, { store, sources }, listed), 200, CACHE.page);
    }
    throw new NotFound();
  }

  async function failure(error: unknown, url: URL): Promise<Response> {
    if (error instanceof NotFound) {
      return htmlResponse(errorPage(await context(), "notFound"), 404, CACHE.notFound);
    }
    logger?.error("site.request_failed", { path: url.pathname, ...describe(error) });
    try {
      return await htmlResponse(errorPage(await context(), "generic"), 500, CACHE.failure);
    } catch {
      return new Response(BARE_FAILURE, {
        status: 500,
        headers: { "content-type": HTML_TYPE, "cache-control": CACHE.failure },
      });
    }
  }

  return async (request) => {
    const head = request.method === "HEAD";
    const url = new URL(request.url);
    const pathname = within(url.pathname);
    if (request.method !== "GET" && !head) {
      const found = pathname === null ? undefined : mounted.actions.get(pathname);
      return withSecurity(
        found === undefined ? bare(405, { allow: "GET, HEAD" }) : await act(found, request),
        false,
      );
    }
    let response: Response;
    try {
      if (pathname !== null) response = await route(pathname, url, request);
      // The base itself is the home page's address without its slash.
      else if (url.pathname === base) response = bare(308, { location: `${base}/${url.search}` });
      else throw new NotFound();
    } catch (error) {
      response = await failure(error, url);
    }
    return withSecurity(response, head);
  };
}

// Platforms build the site from the engine's `SiteParts`, so options this site requires and the
// parts do not carry fail typecheck here.
createSite satisfies SiteFactory;
