import type { Logger } from "@tracker/kernel";

import type { LocaleId, LocalePack, SourceState } from "./ports.ts";
import type { Delivery, Entry, Identity, Reading } from "./records.ts";

/** Markup that is safe to put into a page as it is. Produced only by `@tracker/ui`. */
export type SafeHtml = string & { readonly __safeHtml: true };

/**
 * A page a source mounts on the reader site, served at `/s/<sourceId>/<pageName>`. The page named
 * "" is the source's index, served at `/s/<sourceId>/`.
 */
export interface SourcePage {
  // Label in the site navigation, per locale. Omit to leave the page out of the navigation.
  readonly nav?: Readonly<Record<LocaleId, string>>;
  render(ctx: PageContext, request: { readonly url: URL }): Promise<PageBody>;
}

export interface PageBody {
  readonly title: string;
  readonly html: SafeHtml;
}

/**
 * A panel a source fills on one of the site's generic pages. Its render follows the rules of a
 * page render: it reads and never writes.
 */
export interface SourcePanel {
  // Null: nothing to show, and the site leaves the panel out.
  render(ctx: PageContext): Promise<PanelBody | null>;
}

export interface PanelBody {
  readonly title: string;
  readonly html: SafeHtml;
}

/**
 * What a page render gets. It reads and never writes: no model, no fetch, no secrets and no
 * blobs, and only the reading half of the source's own state.
 */
export interface PageContext {
  now(): number;
  readonly locale: LocalePack;
  readonly timeZone: string;
  readonly log: Logger;
  // The path a browser requests for a path on the site, such as `/e/<id>`: under the base the
  // site is mounted at, if any. Every link and form action a page renders goes through it.
  sitePath(path: string): string;
  // Read-only view of this source's private state: get and list only.
  readonly state: Pick<SourceState, "get" | "list">;
  // Who is asking, when the platform knows. A page rendered for someone is never cached for
  // anyone else. Always null for a panel, which renders on a page cached for everyone.
  readonly identity: Identity | null;
  // Read-only view of this source's entries, their current readings and their deliveries.
  readonly entries: {
    get(key: string): Promise<Entry | null>;
    // The entry's current reading, or null when it has none.
    reading(key: string): Promise<Reading | null>;
    deliveries(key: string): Promise<readonly Delivery[]>;
  };
}
