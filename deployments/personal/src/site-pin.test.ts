import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "8fa3d815afe8d8e418c45097748664b9d6f986b24a1dbbe2b5bdf9fe66b7380f",
  status: "fe35d555ed96069e6589120cf737dcad526c2b4a8ac57fb76a8ed299923f617a",
  entry: "972c40cdcc9a37a7d9b57551e9d3a39334610a608513fb75430236b07e972f4e",
  stylesheet: "f8ab43195cf40bf10ad7c03977708361781b0a3d7d9962b3d51205eb19f0a194",
  notFound: "3d863ba6b2e8d529084728a964400d51ac9737c7945853d141fce19237d52993",
  sourcePage: "3d863ba6b2e8d529084728a964400d51ac9737c7945853d141fce19237d52993",
  archive: "631c93e76cf7b4bfe87083cc64d7abbde43ba005226bb60698bf1a767586735b",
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
    archive: new Request(new URL("/d/daily", run.deployment.siteOrigin)),
    head: new Request(new URL("/", run.deployment.siteOrigin), { method: "HEAD" }),
    post: new Request(new URL("/", run.deployment.siteOrigin), { method: "POST" }),
  };
  const actual: Record<string, string> = {};
  for (const [name, request] of Object.entries(requests)) {
    actual[name] = await digest(await run.site(request));
  }
  assert.deepEqual(actual, PINNED);
});
