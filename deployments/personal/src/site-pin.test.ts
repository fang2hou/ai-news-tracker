import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "3bc6b6ca36c770dbc39c89230e59c981c3751357097d99a3a15d41660199b4bc",
  status: "46d63db4ea21edb68d15fd73520abe362833460322c7ce963528a6fc1f5f6d54",
  entry: "4a21f5d0b51eaa2e1756bbe217a5a5a8acb29676eb132f2743a6423930fb8b1f",
  stylesheet: "35ab5b49d686bd5975f3a07fb443b96c3133802ae56b7e6d9f08ec4cb4a7afce",
  notFound: "ccf30a604c22c64d6c5614f07f688586d3fa29fbc462751145f52d9489436517",
  sourcePage: "ccf30a604c22c64d6c5614f07f688586d3fa29fbc462751145f52d9489436517",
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
