import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import type { Route } from "./output.ts";
import { assertDistinctRoutes, routeId, routesFor } from "./routing.ts";

const route = (part: Partial<Route> & Pick<Route, "from" | "to">): Route => ({
  minTier: 1,
  expiresAfterHours: 6,
  ...part,
});

test("a route id reads as source, tag filter, output", () => {
  assert.equal(routeId({ from: "hn", to: "news" }), "hn>news");
  assert.equal(
    routeId({ from: "changelog", tags: ["codex", "claude-code"], to: "news" }),
    "changelog[claude-code,codex]>news",
  );
});

test("a route id ignores tag order, duplicates and policy", () => {
  const a = route({ from: "x", tags: ["b", "a", "b"], to: "news", minTier: 3, paceMinutes: 10 });
  const b = route({ from: "x", tags: ["a", "b"], to: "news", dryRun: true });
  assert.equal(routeId(a), routeId(b));
});

test("a tag cannot imitate the separators", () => {
  assert.notEqual(
    routeId({ from: "x", tags: ["a,b"], to: "news" }),
    routeId({ from: "x", tags: ["a", "b"], to: "news" }),
  );
  assert.equal(routeId({ from: "x", tags: ["a]>b"], to: "news" }), "x[a%5D%3Eb]>news");
  assert.notEqual(routeId({ from: "x", tags: [], to: "news" }), routeId({ from: "x", to: "news" }));
});

test("distinct routes pass, a shared id is a configuration error", () => {
  assertDistinctRoutes([
    route({ from: "hn", to: "news" }),
    route({ from: "hn", to: "ops" }),
    route({ from: "hn", tags: ["ai"], to: "news" }),
  ]);
  assert.throws(
    () =>
      assertDistinctRoutes([
        route({ from: "hn", to: "news", minTier: 1 }),
        route({ from: "hn", to: "news", minTier: 3 }),
      ]),
    (error: unknown) => error instanceof AppError && error.code === "invalid_config",
  );
});

test("routes match on source and, when set, on a shared tag", () => {
  const all = route({ from: "changelog", to: "news" });
  const codex = route({ from: "changelog", tags: ["codex", "cursor"], to: "tools" });
  const hn = route({ from: "hn", to: "news", minTier: 3 });
  const routes = [codex, hn, all];
  assert.deepEqual(routesFor({ source: "changelog", tags: ["codex"] }, routes), [codex, all]);
  assert.deepEqual(routesFor({ source: "changelog", tags: ["claude-code"] }, routes), [all]);
  assert.deepEqual(routesFor({ source: "changelog", tags: [] }, routes), [all]);
  assert.deepEqual(routesFor({ source: "hn", tags: ["codex"] }, routes), [hn]);
  assert.deepEqual(routesFor({ source: "x", tags: ["codex"] }, routes), []);
});
