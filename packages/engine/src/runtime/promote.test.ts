import assert from "node:assert/strict";
import { test } from "node:test";

import type { Route } from "../output.ts";
import type { Identity } from "../records.ts";
import {
  MINUTE,
  discard,
  harness,
  notify,
  seed,
  testOutput,
  testSource,
  timeline,
} from "./harness.ts";
import type { Harness, TestOutput, TestSource } from "./harness.ts";
import { PROMOTE_RULE, promotedBy } from "./promote.ts";

const SATO: Identity = { id: "id-sato-0001", name: "Sato" };
const SUZUKI: Identity = { id: "suzuki", name: "Suzuki" };

interface Setup {
  readonly h: Harness;
  readonly source: TestSource;
  readonly news: TestOutput;
  readonly alerts: TestOutput;
}

// A source whose entries arrive by action, with a news route from tier 1 and an alerts route from
// tier 2.
function setup(routes?: readonly Route[], polls = false): Setup {
  const source = testSource("alpha", { pollEveryMinutes: polls ? 5 : null });
  const news = testOutput("news");
  const alerts = testOutput("alerts");
  const h = harness({
    sources: [source],
    outputs: { news, alerts },
    routes: routes ?? [
      { from: "alpha", to: "news", minTier: 1, expiresAfterHours: 24 },
      { from: "alpha", to: "alerts", minTier: 2, expiresAfterHours: 24 },
    ],
  });
  return { h, source, news, alerts };
}

const entries = (h: Harness, identity: Identity | null = null) =>
  h.engine.actionContext("alpha", identity).entries;

async function proposeAndRead(h: Harness, key: string): Promise<void> {
  await entries(h).propose(seed(key));
  await h.drain();
}

test("an action proposes an entry, and the engine reads it on its normal path", async () => {
  const { h, source } = setup();
  const first = await entries(h).propose(seed("a1"));
  assert.equal(first.created, true);
  assert.equal(first.entry.status, "queued");
  assert.deepEqual(h.queue.takeDue(h.clock.now()), [{ kind: "read", entry: first.entry.id }]);
  await h.handle({ kind: "read", entry: first.entry.id });
  const read = await h.entry("alpha", "a1");
  assert.equal(read.status, "listed");
  assert.equal(read.outcome, "timeline");
  const again = await entries(h).propose(seed("a1", { title: "Another title" }));
  assert.equal(again.created, false);
  assert.equal(again.entry.title, "Title a1");
  assert.deepEqual(h.queue.takeDue(h.clock.now()), []);
  assert.equal((await entries(h).get("a1"))?.id, read.id);
  assert.equal(await entries(h).get("missing"), null);
  assert.equal(source.reads.length, 1);
});

test("promote publishes a discarded entry and notifies it once on every route, naming who asked", async () => {
  const { h, source, news, alerts } = setup();
  source.answer("a1", discard);
  await proposeAndRead(h, "a1");
  const discarded = await h.entry("alpha", "a1");
  assert.equal(discarded.status, "discarded");
  assert.equal(discarded.listedAt, null);

  h.clock.advance(MINUTE);
  assert.equal(await entries(h, SATO).promote("a1", SATO), true);
  const promoted = await h.entry("alpha", "a1");
  assert.equal(promoted.status, "listed");
  assert.equal(promoted.outcome, "notify");
  // The highest floor of its routes, so the alerts route takes it too.
  assert.equal(promoted.tier, 2);
  assert.equal(promoted.listedAt, h.clock.now());
  assert.equal(promoted.readingId, discarded.readingId);
  assert.equal(promoted.version, discarded.version + 1);

  const verdicts = await h.store.listVerdicts(promoted.id);
  assert.deepEqual(
    verdicts.map((verdict) => [verdict.rule.id, verdict.outcome, verdict.tier, verdict.reasons]),
    [
      ["alpha.rule", "discard", null, ["test.discard"]],
      [PROMOTE_RULE.id, "notify", 2, ["promoted"]],
    ],
  );
  assert.deepEqual(verdicts[1]?.inputs, { by: { id: SATO.id, name: SATO.name } });
  assert.equal(verdicts[1]?.readingId, discarded.readingId);
  assert.deepEqual(promotedBy(verdicts[1] ?? assert.fail("no verdict")), SATO);
  assert.equal(promotedBy(verdicts[0] ?? assert.fail("no verdict")), null);
  assert.ok(h.log.records.some((record) => record.event === "engine.entry.promoted"));

  await h.drain();
  assert.deepEqual(
    news.received.map((one) => [one.entry, one.tier]),
    [[promoted.id, 2]],
  );
  assert.deepEqual(
    alerts.received.map((one) => [one.entry, one.tier]),
    [[promoted.id, 2]],
  );

  // Asking again, by anyone, finds it done: nothing is appended and nothing is sent again.
  assert.equal(await entries(h, SUZUKI).promote("a1", SUZUKI), true);
  await h.minutes(30);
  assert.equal((await h.store.listVerdicts(promoted.id)).length, 2);
  assert.equal(news.calls.length, 1);
  assert.equal(alerts.calls.length, 1);
  assert.equal((await h.store.listDeliveries(promoted.id)).length, 2);
});

test("promote changes nothing and answers false without a stored document to publish", async () => {
  const { h, source } = setup();
  assert.equal(await entries(h).promote("missing", SATO), false);

  // Proposed and not read yet.
  await entries(h).propose(seed("queued"));
  assert.equal(await entries(h).promote("queued", SATO), false);
  await h.drain();

  // A read that found nothing to publish stores no document.
  source.answer("empty", "nothing");
  await proposeAndRead(h, "empty");
  const empty = await h.entry("alpha", "empty");
  assert.equal(empty.status, "discarded");
  assert.equal(await entries(h).promote("empty", SATO), false);
  assert.deepEqual(
    (await h.store.listVerdicts(empty.id)).map((verdict) => verdict.rule.id),
    ["engine.nothing"],
  );
  assert.equal((await h.entry("alpha", "empty")).version, empty.version);

  // Being read: the reader's lease is left alone.
  source.answer("busy", "hang");
  const { entry } = await entries(h).propose(seed("busy"));
  assert.equal(await h.handle({ kind: "read", entry: entry.id }), "hung");
  const reading = await h.entry("alpha", "busy");
  assert.equal(reading.status, "reading");
  assert.equal(await entries(h).promote("busy", SATO), false);
  assert.equal((await h.entry("alpha", "busy")).version, reading.version);
  assert.deepEqual(await h.store.listVerdicts(entry.id), []);
});

test("promote only moves an entry up: a higher standing is kept, a skipped delivery is revived", async () => {
  // Already notified at tier 3 on every route: true, and nothing is appended.
  {
    const { h, source, news } = setup();
    source.answer("top", notify(3));
    await proposeAndRead(h, "top");
    const before = await h.entry("alpha", "top");
    assert.equal(await entries(h).promote("top", SATO), true);
    const after = await h.entry("alpha", "top");
    assert.equal(after.version, before.version);
    assert.equal(after.tier, 3);
    assert.equal((await h.store.listVerdicts(after.id)).length, 1);
    assert.equal(news.calls.length, 1);
  }
  // On the timeline: notified at the routes' highest floor.
  {
    const { h, source, news, alerts } = setup();
    source.answer("t1", timeline);
    await proposeAndRead(h, "t1");
    assert.equal(await entries(h).promote("t1", SATO), true);
    await h.drain();
    assert.equal((await h.entry("alpha", "t1")).tier, 2);
    assert.equal(news.received.length, 1);
    assert.equal(alerts.received.length, 1);
  }
  // Notified at tier 1, so the alerts route skipped it: promote raises it to 2 and revives it.
  {
    const { h, source, news, alerts } = setup();
    source.answer("n1", notify(1));
    await proposeAndRead(h, "n1");
    const low = await h.entry("alpha", "n1");
    assert.deepEqual(
      (await h.store.listDeliveries(low.id)).map((one) => [one.output, one.state]),
      [
        ["news", "sent"],
        ["alerts", "skipped"],
      ],
    );
    assert.equal(await entries(h).promote("n1", SATO), true);
    await h.drain();
    assert.equal((await h.entry("alpha", "n1")).tier, 2);
    assert.equal(news.calls.length, 1);
    assert.deepEqual(
      alerts.received.map((one) => one.tier),
      [2],
    );
  }
  // No routes: tier 1.
  {
    const { h, source } = setup([]);
    source.answer("solo", discard);
    await proposeAndRead(h, "solo");
    assert.equal(await entries(h).promote("solo", SATO), true);
    assert.equal((await h.entry("alpha", "solo")).tier, 1);
  }
});

test("a later reading never demotes a promoted entry", async () => {
  const { h, source, news } = setup(undefined, true);
  source.publish("p1").answer("p1", discard);
  await h.minutes(1);
  assert.equal((await h.entry("alpha", "p1")).outcome, "discard");
  assert.equal(await entries(h).promote("p1", SATO), true);
  await h.drain();

  source.answer("p1", discard);
  source.revisions.push({ key: "p1", change: { facts: { n: 2 }, reason: "edited" } });
  await h.minutes(10);
  const reread = await h.entry("alpha", "p1");
  assert.equal(reread.readRevision, 2);
  assert.equal(reread.status, "listed");
  assert.equal(reread.outcome, "notify");
  assert.equal(reread.tier, 2);
  assert.deepEqual(
    (await h.store.listVerdicts(reread.id)).map((verdict) => verdict.outcome),
    ["discard", "notify", "discard"],
  );
  assert.equal(news.calls.length, 1);
});

test("an action context holds the source's own state, the secrets, the locale and who is asking", async () => {
  const { h } = setup();
  const ctx = h.engine.actionContext("alpha", SATO);
  assert.equal(ctx.now(), h.clock.now());
  assert.equal(ctx.siteOrigin, "https://news.example.com");
  assert.equal(ctx.sitePath("/s/alpha/"), "/s/alpha/");
  assert.equal(ctx.locale.id, "en");
  assert.deepEqual(ctx.identity, SATO);
  assert.equal(h.engine.actionContext("alpha", null).identity, null);
  assert.equal(await ctx.entries.reading("missing"), null);
  await entries(h).propose(seed("r1"));
  assert.equal(await ctx.entries.reading("r1"), null);
  await h.drain();
  const read = await h.entry("alpha", "r1");
  assert.equal((await ctx.entries.reading("r1"))?.id, read.readingId);
  await ctx.state.put("recent", "k", { n: 1 });
  assert.deepEqual((await h.platform.state("alpha").get("recent", "k"))?.value, { n: 1 });
  assert.equal(await h.platform.state("beta").get("recent", "k"), null);
  await assert.rejects(ctx.secrets.get("MISSING"), { code: "secret_missing" });
  assert.throws(() => h.engine.actionContext("beta", null), { code: "not_found" });
  assert.throws(() => h.engine.actionContext("alpha", { id: "", name: "Nobody" }), {
    code: "invalid_data",
  });
  await assert.rejects(entries(h).promote("k", { id: "x", name: " padded" }), {
    code: "invalid_data",
  });
  await assert.rejects(entries(h).propose({ ...seed("bad"), facts: { n: 1.5 } }), {
    code: "invalid_data",
  });
});
