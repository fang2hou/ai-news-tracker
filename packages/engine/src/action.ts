import type { Json, Logger } from "@tracker/kernel";

import type { LocalePack, Secrets, SourceState } from "./ports.ts";
import type { Entry, EntrySeed, Identity, Reading } from "./records.ts";

/**
 * A request a source accepts that changes something, served at `/s/<sourceId>/<actionName>` for
 * every method but GET and HEAD, which stay with pages. The site applies its write boundary
 * before the action runs, so the action reads a body that is within the cap, of a type it
 * declared, and not sent by another site.
 */
export interface SourceAction<Facts = Json> {
  // The media types, without parameters, of the request bodies this action reads. The site answers
  // 415 to any other before calling it.
  readonly accepts: readonly string[];
  handle(ctx: ActionContext<Facts>, request: Request): Promise<Response>;
}

/**
 * What an action runs with. It gets no model and no fetch: it records the request and returns,
 * and anything that needs the network or a model happens in the source's `read`.
 */
export interface ActionContext<Facts = Json> {
  now(): number;
  readonly locale: LocalePack;
  readonly log: Logger;
  // The site's origin: scheme, host and port, never a path. The absolute URL of a path on the site
  // is `siteOrigin + sitePath(path)`.
  readonly siteOrigin: string;
  // The path a browser requests for a path on the site, such as `/s/<source>/`: under the base
  // the site is mounted at, if any. Every link and redirect an action answers goes through it.
  sitePath(path: string): string;
  // Read and write, this source's namespace.
  readonly state: SourceState;
  readonly secrets: Secrets;
  // Who is asking, when the platform knows. Null when it does not, or cannot identify anyone.
  readonly identity: Identity | null;
  readonly entries: {
    propose(
      seed: EntrySeed<Facts>,
    ): Promise<{ readonly created: boolean; readonly entry: Entry<Facts> }>;
    get(key: string): Promise<Entry<Facts> | null>;
    // The entry's current reading, or null when it has none. Read only, as on a page.
    reading(key: string): Promise<Reading | null>;
    /**
     * Publishes and notifies the entry whatever its verdict said: appends a verdict under the
     * engine's `engine.promote` rule naming `by`, lists the entry, and plans its deliveries as a
     * `notify` verdict does, at the highest tier floor of the routes it travels on, never below
     * its current tier. Every invariant holds: it reaches an output at most once, its outcome only
     * moves up, and the verdict log is append-only. True when the entry is published and
     * notified, including when it already was, which appends nothing. False, changing nothing,
     * when the entry is unknown, is being read, or has no stored reading with a document.
     */
    promote(key: string, by: Identity): Promise<boolean>;
  };
}
