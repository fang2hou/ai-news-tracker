import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "1fca90d975743d2a8c58f04a69ac6c30b077dde57341d40abcc8d51b49a5473d",
  status: "b30259bd22a95df10570d1670435dd6363c973de80f065a2cff2941f824cd68a",
  entry: "f82ffe66b8568879df51646ff612a6a2dcc50a3c2c92d0fd0697dbe48cde9953",
  stylesheet: "c39dbc85bb343603760dde43e32e993898c022bca7b6e3270cd9145dd95bd517",
  notFound: "35dc356cfcbf4059f559f5e6647e27b63fdaaf4f39057f851cbf30b173a6b1e5",
  sourcePage: "35dc356cfcbf4059f559f5e6647e27b63fdaaf4f39057f851cbf30b173a6b1e5",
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
