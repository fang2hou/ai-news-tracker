import assert from "node:assert/strict";
import { test } from "node:test";

import { manualClock } from "@tracker/engine/memory";
import {
  TEST_EPOCH,
  blobStoreContract,
  engineStoreContract,
  fakeFetch,
  sourceStateContract,
} from "@tracker/engine/testing";

import { memoryPlatform } from "./index.ts";

engineStoreContract("memoryPlatform", () => memoryPlatform().store);
sourceStateContract("memoryPlatform", (clock) => {
  const platform = memoryPlatform({ clock });
  return (source) => platform.state(source);
});
blobStoreContract("memoryPlatform", () => memoryPlatform().blobs);

test("memoryPlatform shares one clock between the queue, state and the caller", async () => {
  const clock = manualClock(TEST_EPOCH);
  const platform = memoryPlatform({ clock });
  assert.equal(platform.clock, clock);
  await platform.queue.send({ kind: "poll", source: "alpha" }, { delaySeconds: 60 });
  assert.deepStrictEqual(platform.queue.takeDue(platform.clock.now()), []);
  clock.advance(60_000);
  assert.deepStrictEqual(platform.queue.takeDue(clock.now()), [{ kind: "poll", source: "alpha" }]);

  await platform.state("alpha").put("p", "k", 1, { expiresAt: clock.now() + 1 });
  assert.equal((await platform.state("alpha").get("p", "k"))?.value, 1);
  assert.equal(await platform.state("beta").get("p", "k"), null);
  clock.advance(1);
  assert.equal(await platform.state("alpha").get("p", "k"), null);
});

test("memoryPlatform has no network unless given a fetch", async () => {
  await assert.rejects(memoryPlatform().fetch("https://example.com/"), { code: "address_blocked" });
  const fetch = fakeFetch({ "https://example.com/": { body: "ok" } });
  const platform = memoryPlatform({ fetch });
  assert.equal(await (await platform.fetch("https://example.com/")).text(), "ok");
});

test("memoryPlatform identifies nobody unless given a way to", async () => {
  const request = new Request("https://news.example.com/s/alpha/submit", { method: "POST" });
  assert.equal("identify" in memoryPlatform(), false);
  const identified = memoryPlatform({
    identify: async (asked) => (asked === request ? { id: "sato", name: "Sato" } : null),
  });
  assert.deepStrictEqual(await identified.identify?.(request), { id: "sato", name: "Sato" });
});

test("memoryPlatform takes secrets and pause switches", async () => {
  const platform = memoryPlatform({ secrets: { TOKEN: "t" }, paused: { notifications: true } });
  assert.equal(await platform.secrets.get("TOKEN"), "t");
  await assert.rejects(platform.secrets.get("OTHER"), { code: "secret_missing" });
  assert.deepStrictEqual(platform.paused, { ai: false, notifications: true });
  assert.deepStrictEqual(memoryPlatform().paused, { ai: false, notifications: false });
});

test("memoryPlatform omits pdfText unless injected", async () => {
  assert.equal("pdfText" in memoryPlatform(), false);
  const platform = memoryPlatform({ pdfText: async () => "PDF text" });
  assert.equal(await platform.pdfText?.(new Uint8Array(), 1000), "PDF text");
});
