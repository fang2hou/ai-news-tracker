import type { Clock, Logger } from "@tracker/kernel";

import type { ActionContext } from "./action.ts";
import type { Deployment } from "./output.ts";
import type { Platform } from "./platform.ts";
import type { LocalePack, SourceState } from "./ports.ts";
import type { Identity } from "./records.ts";
import type { Engine } from "./runtime/engine.ts";
import type { EngineStore } from "./store.ts";

/**
 * What the reader site is built from. `@tracker/site` checks its `createSite` against
 * `SiteFactory`, so a change to either side fails typecheck in every platform that builds a site.
 */
export interface SiteParts {
  readonly store: EngineStore;
  readonly locale: LocalePack;
  readonly siteOrigin: string;
  readonly clock: Clock;
  readonly timeZone: string;
  readonly logger?: Logger;
  readonly sources: Deployment["sources"];
  // The routes, so an entry page can tell a notification held for quiet hours.
  readonly routes: Deployment["routes"];
  // Reads one source's private state; the site gives a source's pages only these two reads.
  readonly state: (source: string) => Pick<SourceState, "get" | "list">;
  // Who sent a request, when the platform can tell.
  readonly identify?: (request: Request) => Promise<Identity | null>;
  // The context a request to a source's action runs with, from the engine.
  readonly actions: (source: string, identity: Identity | null) => ActionContext;
}

export type SiteHandler = (request: Request) => Promise<Response>;

/**
 * The reader site's factory. A platform may not import `@tracker/site`, so a deployment hands
 * its `createSite` to the platform's entry points.
 */
export type SiteFactory = (parts: SiteParts) => SiteHandler;

/** The site's parts from a deployment, the platform it runs on and the engine over both. */
export function siteParts(
  deployment: Deployment,
  platform: Platform,
  engine: Pick<Engine, "actionContext">,
  logger?: Logger,
): SiteParts {
  return {
    store: platform.store,
    locale: deployment.locale,
    siteOrigin: deployment.siteOrigin,
    clock: platform.clock,
    timeZone: deployment.timeZone,
    ...(logger === undefined ? {} : { logger }),
    sources: deployment.sources,
    routes: deployment.routes,
    state: (source) => platform.state(source),
    ...(platform.identify === undefined ? {} : { identify: platform.identify.bind(platform) }),
    actions: (source, identity) => engine.actionContext(source, identity),
  };
}
