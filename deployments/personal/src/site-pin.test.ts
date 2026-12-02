import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "c1cf4cd4b56ed3c8d962596d8ee1fd30c07027e7927c6663839f39caee4e1dd0",
  status: "4198de7caf3483b0324e74aa05054185b1b79305b4151108bd31988058bd46ce",
  entry: "e25cf644fb5036a7a42e46f8a1e46a53053122583664dfa47632e3ee0bd9d8e0",
  stylesheet: "c0081a3e93457847ca8e0f1440569ec891333697956122862c50b40231e0f3c8",
  notFound: "5f99f19bbe5de105ce861c465c297897bb161993308ddde94f3e0885930362f6",
  sourcePage: "5f99f19bbe5de105ce861c465c297897bb161993308ddde94f3e0885930362f6",
  head: "8488f8dcad5a67644ad926d961c6ccc7d8e01984472b95c502b24090ae62c628",
  post: "c1b115a3fcc5263048d53986cabcc91605a89b80e0d2738775b9ca3d9c968522",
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
