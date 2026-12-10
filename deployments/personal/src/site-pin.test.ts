import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "2d1384598ed9a214212261b0a3c3c6c74a3b8627cd8e8cbfec2056a284198cd6",
  status: "f5220c599e654b6d72811b622aaead57571e0a9fe3749b134f8308d3663dcd48",
  entry: "454d8ac4cbb5e0198c904f0f350652ca290e4c2b23cf3bc78e5f21bc80ff7553",
  stylesheet: "9272a69729a57a0588f16b4db79dfc612040891c081c85096ca17851355604d6",
  notFound: "b1e25d6c54ab72530dc729aeb3e300c4b1001bc9f61ad965e4b6fc2b18f54233",
  sourcePage: "b1e25d6c54ab72530dc729aeb3e300c4b1001bc9f61ad965e4b6fc2b18f54233",
  head: "0c27b3873607f107f7ca7846af041eb7e9ca45ac687eec207df2825a8fc5ef48",
  post: "e44c47e1d764ff8a98722d61761eae7e8b42889e2f5be3ee046c9684ca06c6c3",
};

async function digest(response: Response): Promise<string> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).toSorted();
  const body = new Uint8Array(await response.arrayBuffer());
  const bodyHash = await sha256Hex(body);
  return sha256Hex([String(response.status), ...headers, bodyHash].join("\n"));
}

test("a composition whose sources mount no page renders the site exactly as pinned", async () => {
  const run = offlineRun({ sources: ["changelog"] });
  await run.minutes(90);
  const timeline = await run.page("/");
  const entry = /\/e\/[0-9a-f]{64}/u.exec(timeline.html)?.[0] ?? assert.fail("no entry link");
  const stylesheet =
    /\/assets\/site\.[0-9a-f]{16}\.css/u.exec(timeline.html)?.[0] ?? assert.fail("no stylesheet");
  const requests: Record<string, Request> = {
    timeline: new Request(new URL("/", run.deployment.siteOrigin)),
    status: new Request(new URL("/status", run.deployment.siteOrigin)),
    entry: new Request(new URL(entry, run.deployment.siteOrigin)),
    stylesheet: new Request(new URL(stylesheet, run.deployment.siteOrigin)),
    notFound: new Request(new URL("/nope", run.deployment.siteOrigin)),
    sourcePage: new Request(new URL("/s/changelog/trend", run.deployment.siteOrigin)),
    head: new Request(new URL("/", run.deployment.siteOrigin), { method: "HEAD" }),
    post: new Request(new URL("/", run.deployment.siteOrigin), { method: "POST" }),
  };
  const actual: Record<string, string> = {};
  for (const [name, request] of Object.entries(requests)) {
    actual[name] = await digest(await run.site(request));
  }
  assert.deepEqual(actual, PINNED);
});
