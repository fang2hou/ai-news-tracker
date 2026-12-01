import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte: status, every header and the body of each page,
// after the same offline run. A change to the markup, the stylesheet or the headers shows here
// and is pinned again on purpose. The composition also has Hacker News, which adds its page to
// the navigation, so the pin is taken from the composition with the changelog source alone.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "3a78a0e6756ccc2855a208f49bd1e58e183e67b72f0f36bbca6eadc17501ac20",
  status: "566630fb4e0bfee825d659a552bdcaf0f3b8e3091a281b5a0fbe40550d469d0b",
  entry: "55c9824bfdb933cceace0f9625da0b6315eb1c2ce75163943722f3867d97f4bf",
  stylesheet: "78dcda4b6f2d4f3dde6f1edc389dd43a9731a93ad2fbfd7e908b8023c9218bfb",
  notFound: "081901a85ddcc0e7fcbd0adfa72bcf69030fa8746d347b4d4dc7d4742185eecf",
  sourcePage: "081901a85ddcc0e7fcbd0adfa72bcf69030fa8746d347b4d4dc7d4742185eecf",
  head: "44461ba120cb8c22be23d0d0f2501814734c5c64c60f4d83ecb524d859b5d834",
  post: "d8a8f7d320a69583938d347f35a9b6e9169276e6eb868c03db6931b8206eaf54",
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
