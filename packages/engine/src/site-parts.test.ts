import assert from "node:assert/strict";
import { test } from "node:test";

import type { Identity } from "./records.ts";
import { harness, testPlatform } from "./runtime/harness.ts";
import { siteParts } from "./site-parts.ts";
import { recordingLogger } from "./testing/logger.ts";

test("siteParts takes the site's parts from the deployment, the platform and the engine", async () => {
  const h = harness({ sources: [], outputs: {}, routes: [] });
  const log = recordingLogger();
  const parts = siteParts(h.deployment, h.platform, h.engine, log);
  assert.equal(parts.store, h.platform.store);
  assert.equal(parts.clock, h.platform.clock);
  assert.equal(parts.locale, h.deployment.locale);
  assert.equal(parts.siteOrigin, h.deployment.siteOrigin);
  assert.equal(parts.timeZone, h.deployment.timeZone);
  assert.equal(parts.sources, h.deployment.sources);
  assert.equal(parts.routes, h.deployment.routes);
  assert.equal(parts.logger, log);
  assert.equal(parts.identify, undefined);
  await h.platform.state("x").put("p", "k", 1);
  assert.equal((await parts.state("x").get("p", "k"))?.value, 1);
  assert.throws(() => parts.actions("x", null), { code: "not_found" });
  assert.equal("logger" in siteParts(h.deployment, h.platform, h.engine), false);
});

test("siteParts keeps the platform's identify bound to the platform", async () => {
  const h = harness({ sources: [], outputs: {}, routes: [] });
  const reader: Identity = { id: "r1", name: "Reader" };
  const platform = {
    ...testPlatform(h.clock),
    reader,
    async identify(this: { readonly reader: Identity }) {
      return this.reader;
    },
  };
  const parts = siteParts(h.deployment, platform, h.engine);
  assert.deepStrictEqual(await parts.identify?.(new Request("https://news.example.com/")), reader);
});
