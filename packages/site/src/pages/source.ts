import { entryId, slugSchema } from "@tracker/engine";
import type {
  EngineStore,
  PageContext as SourcePageContext,
  Source,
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

export interface SourcePages {
  // By path, `/s/<source>/<page>`.
  readonly byPath: ReadonlyMap<string, Mounted>;
  readonly nav: readonly { readonly href: string; readonly label: string }[];
}

export const SOURCE_PAGE_PATH = /^\/s\/[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/u;

/**
 * Every page the sources mount, checked once when the site is built: source ids and page names
 * must be slugs, so that every path is a plain `/s/<source>/<page>`.
 */
export function mountSourcePages(
  sources: readonly AnySource[],
  locale: SourcePageContext["locale"]["id"],
): SourcePages {
  const byPath = new Map<string, Mounted>();
  const nav: { href: string; label: string }[] = [];
  for (const source of sources) {
    const pages = source.pages ?? {};
    for (const name of Object.keys(pages)) {
      const mounted = pages[name];
      if (mounted === undefined) continue;
      if (!slugSchema.safeParse(source.id).success || !slugSchema.safeParse(name).success) {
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
  }
  return { byPath, nav };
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
}

/**
 * What one render of a source's page or panel gets: its own reads and nothing that writes.
 * `part` names what renders, for the log.
 */
export function sourcePageContext(deps: PageDeps, source: string, part: string): SourcePageContext {
  const { store } = deps;
  const ownEntryId = (key: string): Promise<string> => entryId(source, key);
  return Object.freeze({
    now: deps.now,
    locale: deps.locale,
    timeZone: deps.timeZone,
    log: deps.logger?.child({ source, page: part }) ?? silent,
    state: readOnly(deps.state(source)),
    entries: Object.freeze({
      async get(key: string) {
        const entry = await store.getEntry(await ownEntryId(key));
        return entry !== null && entry.source === source ? entry : null;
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
  url: URL,
): Promise<Html> {
  const body = await mounted.page.render(sourcePageContext(deps, mounted.source, mounted.path), {
    url,
  });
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
