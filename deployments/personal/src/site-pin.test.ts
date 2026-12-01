import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte as it rendered before sources could mount
// pages: status, every header and the body of each page, after the same offline run. The
// composition now has Hacker News too, which adds its page to the navigation, so the pin is
// taken from the composition with the changelog source and its route alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "13b424a198c0faaef1c2cd04cfeb920b34b9ef5a23b1262d882ba89b3deacaa8",
  status: "da55bf167a0d111b5613acbac9637b4e601cd441bd5c85d8bcb0bb2fefa06c10",
  entry: "0055a68f26bbcbafaefdb295c67f17f0fe8f7e49e6af4a376fda6b9e2afc89c6",
  stylesheet: "146f6f8d9f7d2cb81e6d322b814aace8babb06974790647ab1c52fe4b7489c53",
  notFound: "d285ba93f341a24a967d8b8b2a0a59624a0767fc60f8d3e9274a381a2b53cb28",
  sourcePage: "d285ba93f341a24a967d8b8b2a0a59624a0767fc60f8d3e9274a381a2b53cb28",
  head: "44461ba120cb8c22be23d0d0f2501814734c5c64c60f4d83ecb524d859b5d834",
  post: "d8a8f7d320a69583938d347f35a9b6e9169276e6eb868c03db6931b8206eaf54",
};

async function digest(response: Response): Promise<string> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).toSorted();
  const body = new Uint8Array(await response.arrayBuffer());
  const bodyHash = await sha256Hex(body);
  return sha256Hex([String(response.status), ...headers, bodyHash].join("\n"));
}

test("a composition whose sources mount no page renders the site exactly as before", async () => {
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
