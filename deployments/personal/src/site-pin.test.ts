import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256Hex } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// The changelog-only site, pinned byte for byte as it rendered before sources could mount
// pages: status, every header and the body of each page, after the same offline run. The
// timeline and entry pins were taken again when cold-start entries stopped carrying a tier.
const PINNED: Readonly<Record<string, string>> = {
  timeline: "8415022d8da8d7cf934af8c3134134ebf57a8b3da4c4aa4eb1e1f8631dde4df1",
  status: "da55bf167a0d111b5613acbac9637b4e601cd441bd5c85d8bcb0bb2fefa06c10",
  entry: "5585de29185802a771344f74f7589ed891e22df3f9e523ca5ec21875b3493fb9",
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
  const run = offlineRun();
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
