import assert from "node:assert/strict";
import { test } from "node:test";

import type { Deployment, SiteParts } from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import { TEST_EPOCH, scriptedLlm, testLocale } from "@tracker/engine/testing";

import { memoryRun } from "./run.ts";

const deployment: Deployment = {
  locale: testLocale("en"),
  siteOrigin: "https://example.org/news",
  timeZone: "UTC",
  llm: () => scriptedLlm(),
  sources: [],
  outputs: {},
  routes: [],
};

test("memoryRun builds the site from the engine's parts and requests pages under its base", async () => {
  const requests: Request[] = [];
  const parts: SiteParts[] = [];
  const clock = manualClock(TEST_EPOCH);
  const run = memoryRun(deployment, {
    clock,
    site: (given) => {
      parts.push(given);
      return async (request) => {
        requests.push(request);
        return new Response(`at ${new URL(request.url).pathname}`, {
          status: request.method === "POST" ? 303 : 200,
          headers: request.method === "POST" ? { location: "/news/done" } : {},
        });
      };
    },
  });
  assert.equal(parts[0]?.store, run.platform.store);
  assert.deepEqual(await run.page("/e/x?y=1"), { status: 200, html: "at /news/e/x" });
  assert.deepEqual(await run.post("/s/a/b", { k: "v" }), { status: 303, location: "/news/done" });
  assert.equal(requests[0]?.url, "https://example.org/news/e/x?y=1");
  assert.equal(requests[1]?.headers.get("origin"), "https://example.org");
  assert.equal(await requests[1]?.text(), "k=v");
});

test("memoryRun lets minutes pass on the platform's clock, ticking and draining", async () => {
  const clock = manualClock(TEST_EPOCH);
  const run = memoryRun(deployment, { clock, site: () => async () => new Response(null) });
  await run.minutes(3);
  assert.equal(clock.now(), TEST_EPOCH + 3 * 60_000);
  await run.drain();
  assert.deepEqual(run.platform.queue.takeDue(clock.now()), []);
});
