import { AppError } from "@tracker/kernel";

import type { Route } from "./output.ts";
import type { Entry } from "./records.ts";

/**
 * Derived from `from`, `tags` and `to` only, so changing a route's policy keeps its id and its
 * delivery history. Readable on purpose: it appears in jobs, rows and logs. Tags are sorted and
 * deduplicated, and every part is percent-encoded so that no value can imitate the separators.
 */
export function routeId(route: Pick<Route, "from" | "tags" | "to">): string {
  const tags = [...new Set(route.tags)].toSorted().map(encodeURIComponent);
  const filter = route.tags === undefined ? "" : `[${tags.join(",")}]`;
  return `${encodeURIComponent(route.from)}${filter}>${encodeURIComponent(route.to)}`;
}

export function assertDistinctRoutes(routes: readonly Route[]): void {
  const seen = new Set<string>();
  for (const route of routes) {
    const id = routeId(route);
    if (seen.has(id)) throw new AppError("invalid_config", `Two routes share the id ${id}`);
    seen.add(id);
  }
}

/**
 * The routes an entry travels on, in declaration order: those from its source whose tag filter,
 * if any, shares a tag with it. Tier floors are not applied here, because a route below its
 * floor still records a skipped delivery.
 */
export function routesFor(
  entry: Pick<Entry, "source" | "tags">,
  routes: readonly Route[],
): readonly Route[] {
  return routes.filter(
    (route) =>
      route.from === entry.source &&
      (route.tags === undefined || route.tags.some((tag) => entry.tags.includes(tag))),
  );
}
