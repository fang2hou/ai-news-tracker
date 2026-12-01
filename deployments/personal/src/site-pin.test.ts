import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "e13f80c84453d6615cb9373ded427d9e3d58e11f23544d4f9177e657b862297b",
  status: "7cb9a5a61ba899239385286b6b4e8d628bd5cd630950808b8e889870cc0fe66b",
  entry: "044b09540f66d28dd903b7f109b7cc512469178691141b72ff84c7e1aaf22f8e",
  stylesheet: "515b546a3987fbc0a68877fe3fea53c06727760c6a93da46fab1b50dfb57d824",
  notFound: "03e04d5d0001277f689e6180e60e32869da61f2275d9d3b558db3498af401ea9",
  sourcePage: "03e04d5d0001277f689e6180e60e32869da61f2275d9d3b558db3498af401ea9",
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
