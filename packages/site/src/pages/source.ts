import { entryId, slugSchema } from "@tracker/engine";
import type {
  EngineStore,
  Identity,
  PageContext as SourcePageContext,
  Source,
  SourceAction,
  SourcePage,
  SourceState,
} from "@tracker/engine";
import { AppError } from "@tracker/kernel";
import type { Logger } from "@tracker/kernel";
import { embedSafeHtml } from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { page } from "../context.ts";
import type { PageContext } from "../context.ts";

/** The reading half of a source's state. */
export type StateReader = Pick<SourceState, "get" | "list">;

// oxlint-disable-next-line typescript/no-explicit-any -- sources with different Facts and Judgment share no other type; a page uses neither
type AnySource = Source<any, any>;

interface Mounted {
  readonly source: string;
  readonly path: string;
  readonly page: SourcePage;
}

export interface MountedAction {
  readonly source: string;
  readonly path: string;
  readonly action: SourceAction;
}

export interface SourcePages {
  // By path, `/s/<source>/<page>`, and `/s/<source>/` for a source's index page.
  readonly byPath: ReadonlyMap<string, Mounted>;
  // By path, `/s/<source>/<action>`.
  readonly actions: ReadonlyMap<string, MountedAction>;
  readonly nav: readonly { readonly href: string; readonly label: string }[];
}

export const SOURCE_PAGE_PATH = /^\/s\/[a-z][a-z0-9-]*\/(?:[a-z][a-z0-9-]*)?$/u;

// A page or an action name: a slug, or "" for a source's index page.
function mountable(source: string, name: string, index: boolean): boolean {
  return (
    slugSchema.safeParse(source).success &&
    (slugSchema.safeParse(name).success || (index && name === ""))
  );
}

/**
 * Every page and action the sources mount, checked once when the site is built: source ids and
 * names must be slugs, so that every path is a plain `/s/<source>/<name>`, except that the page
 * named "" is the source's index at `/s/<source>/`. A page and an action never share a path.
 */
export function mountSourcePages(
  sources: readonly AnySource[],
  locale: SourcePageContext["locale"]["id"],
): SourcePages {
  const byPath = new Map<string, Mounted>();
  const actions = new Map<string, MountedAction>();
  const nav: { href: string; label: string }[] = [];
  for (const source of sources) {
    const pages = source.pages ?? {};
    for (const name of Object.keys(pages)) {
      const mounted = pages[name];
      if (mounted === undefined) continue;
      if (!mountable(source.id, name, true)) {
        throw new AppError(
          "invalid_config",
          `The page "${name}" of "${source.id}" is not a slug.`,
          {
            details: { source: source.id, page: name },
          },
        );
      }
      const path = `/s/${source.id}/${name}`;
      if (byPath.has(path)) {
        throw new AppError("invalid_config", `Two pages are mounted at ${path}.`, {
          details: { path },
        });
      }
      byPath.set(path, { source: source.id, path, page: mounted });
      if (mounted.nav !== undefined) nav.push({ href: path, label: mounted.nav[locale] });
    }
    const declared = source.actions ?? {};
    for (const name of Object.keys(declared)) {
      const action = declared[name];
      if (action === undefined) continue;
      if (!mountable(source.id, name, false)) {
        throw new AppError(
          "invalid_config",
          `The action "${name}" of "${source.id}" is not a slug.`,
          { details: { source: source.id, action: name } },
        );
      }
      const path = `/s/${source.id}/${name}`;
      if (byPath.has(path)) {
        throw new AppError("invalid_config", `A page and an action are both mounted at ${path}.`, {
          details: { path },
        });
      }
      actions.set(path, { source: source.id, path, action });
    }
  }
  return { byPath, actions, nav };
}

const silent: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => silent,
};

// A new object with only the two reads, so that no cast can reach the platform's writes.
function readOnly(state: StateReader): StateReader {
  return Object.freeze({
    get: (partition: string, key: string) => state.get(partition, key),
    list: (partition: string, range?: Parameters<StateReader["list"]>[1]) =>
      state.list(partition, range),
  });
}

export interface PageDeps {
  readonly store: EngineStore;
  readonly state: (source: string) => StateReader;
  readonly locale: SourcePageContext["locale"];
  readonly timeZone: string;
  readonly now: () => number;
  readonly logger: Logger | undefined;
  readonly sitePath: (path: string) => string;
}

/**
 * What one render of a source's page or panel gets: its own reads and nothing that writes.
 * `part` names what renders, for the log.
 */
export function sourcePageContext(
  deps: PageDeps,
  source: string,
  part: string,
  identity: Identity | null,
): SourcePageContext {
  const { store } = deps;
  const ownEntryId = (key: string): Promise<string> => entryId(source, key);
  const own = async (key: string) => {
    const entry = await store.getEntry(await ownEntryId(key));
    return entry !== null && entry.source === source ? entry : null;
  };
  return Object.freeze({
    now: deps.now,
    locale: deps.locale,
    timeZone: deps.timeZone,
    log: deps.logger?.child({ source, page: part }) ?? silent,
    sitePath: deps.sitePath,
    state: readOnly(deps.state(source)),
    identity,
    entries: Object.freeze({
      get: own,
      async reading(key: string) {
        const entry = await own(key);
        if (entry === null || entry.readingId === null) return null;
        return store.getReading(entry.readingId);
      },
      async deliveries(key: string) {
        return store.listDeliveries(await ownEntryId(key));
      },
    }),
  });
}

/** The page's body inside the shared layout. */
export async function sourcePage(
  ctx: PageContext,
  deps: PageDeps,
  mounted: Mounted,
  request: { readonly url: URL; readonly identity: Identity | null },
): Promise<Html> {
  const body = await mounted.page.render(
    sourcePageContext(deps, mounted.source, mounted.path, request.identity),
    { url: request.url },
  );
  const siteName = ctx.pack.label("site.name");
  const tagline = ctx.pack.label("site.tagline");
  return page(ctx, {
    title: `${body.title} · ${siteName}`,
    description: tagline,
    path: mounted.path,
    section: mounted.path,
    openGraph: { type: "website", title: body.title, description: tagline },
    main: embedSafeHtml(body.html),
  });
}
