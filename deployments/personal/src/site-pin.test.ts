import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "4fbd8b1603341745cee9255601d8b092d350fce43d952c229c4ee7834de21b66",
  status: "af46f077ac03375eaf3ecc27f1832eb877998a805c5b778ac214bdde0b7fd94a",
  entry: "62c66ef41d023b6f8bf8e90ef222c71285c71d5c0dfd422da1c3c35f9ff112dc",
  stylesheet: "9b6313ac5a8181a15b3ace7f2cb3468daad51a93880c1d427ee074fd5482cd49",
  notFound: "a644668dbaede0d32a82a145f8ec3fc5d327d9a02e153bfdcad2c4b396d15502",
  sourcePage: "a644668dbaede0d32a82a145f8ec3fc5d327d9a02e153bfdcad2c4b396d15502",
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
