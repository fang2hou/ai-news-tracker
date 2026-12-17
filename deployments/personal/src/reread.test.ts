import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { entryId } from "@tracker/engine";
import type { Entry, Llm } from "@tracker/engine";
import { entryRow, fakeHash } from "@tracker/engine/testing";
import { pinnableTargets } from "@tracker/llm";
import { MIGRATIONS, d1EngineStore } from "@tracker/platform-cloudflare";

import { ICONS, MODELS, SITE_ORIGIN, composition } from "./composition.ts";
import { OFFLINE_EPOCH, WEBHOOKS, offlineRun } from "./offline.ts";
import type { OfflineRun } from "./offline.ts";
import { parseRereadArgs, predict, rereadCommand } from "./reread.ts";
import type { RereadArgs, RereadDeps } from "./reread.ts";
import { inlineSql, wranglerDriver } from "./wrangler-d1.ts";
import type { WranglerD1 } from "./wrangler-d1.ts";

const PINNABLE = pinnableTargets(MODELS);
const GLM = "commandcode/z-ai/glm-5.3-flash";
const DEEPSEEK = "commandcode/deepseek/deepseek-v4.1-flash";
const ID = fakeHash("an entry");
const OTHER = fakeHash("another entry");

const parse = (argv: readonly string[]) =>
  parseRereadArgs(argv, { siteOrigin: SITE_ORIGIN, pinnable: PINNABLE });

test("the chain's two targets are the ones a re-read may pin", () => {
  assert.deepEqual(PINNABLE, [GLM, DEEPSEEK]);
});

test("entries are named by their page on the site or by id, once each", () => {
  assert.deepEqual(parse([`${SITE_ORIGIN}/e/${ID}`, ID, OTHER]), {
    ids: [ID, OTHER],
    options: { model: null, delivery: "auto" },
    check: false,
    yes: false,
  });
  for (const wrong of [
    `https://example.com/e/${ID}`,
    `${SITE_ORIGIN}/s/changelog/${ID}`,
    `${SITE_ORIGIN}/e/${ID.slice(1)}`,
    "orca 1.4.312",
  ]) {
    assert.throws(() => parse([wrong]), { code: "invalid_data" }, wrong);
  }
  assert.throws(() => parse([]), { code: "invalid_data" });
});

test("the delivery mode is one of three, auto by default", () => {
  for (const delivery of ["auto", "send", "skip"] as const) {
    assert.equal(parse(["--delivery", delivery, ID])?.options.delivery, delivery);
  }
  assert.throws(() => parse(["--delivery", "always", ID]), { code: "invalid_data" });
});

test("a model is a target of the chain, by its full name or the end of it", () => {
  assert.equal(parse(["--model", DEEPSEEK, ID])?.options.model, DEEPSEEK);
  assert.equal(parse(["--model", "z-ai/glm-5.3-flash", ID])?.options.model, GLM);
  assert.equal(parse(["--model", "deepseek-v4.1-flash", ID])?.options.model, DEEPSEEK);
  for (const wrong of ["glm", "openrouter/z-ai/glm-5.3-flash", "flash", "glm-5.3"]) {
    assert.throws(() => parse(["--model", wrong, ID]), { code: "invalid_data" }, wrong);
  }
  assert.throws(
    () =>
      parseRereadArgs(["--model", "m", ID], {
        siteOrigin: SITE_ORIGIN,
        pinnable: ["a/m", "b/m"],
      }),
    /more than one/u,
  );
});

test("flags are checked strictly, and --help asks for the usage", () => {
  assert.equal(parse(["--help"]), null);
  const flags = parse(["--check", "--yes", ID]);
  assert.equal(flags?.check, true);
  assert.equal(flags?.yes, true);
  assert.throws(() => parse(["--force", ID]), { code: "invalid_data" });
  assert.throws(() => parse(["--model", ID]), { code: "invalid_data" });
});

test("bound values become SQL literals, and quoted text is left alone", () => {
  assert.equal(
    inlineSql("SELECT ?1, ?10, '?2', \"?3\", ?2 WHERE x = 'it''s ?1'", [
      "a'b",
      null,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      1.5,
    ]),
    "SELECT 'a''b', 1.5, '?2', \"?3\", NULL WHERE x = 'it''s ?1'",
  );
  assert.throws(() => inlineSql("SELECT ?2", ["a"]), { code: "internal" });
  assert.throws(() => inlineSql("SELECT ?1", ["a\u0000b"]), { code: "invalid_data" });
  assert.throws(() => inlineSql("SELECT ?1", [Number.NaN]), { code: "internal" });
  assert.throws(() => inlineSql("SELECT 'open", []), { code: "internal" });
});

// The production database as Wrangler reaches it: each command runs as given, unbound, and the
// answer is printed the way `wrangler d1 execute --json` prints it.
function wranglerDatabase(): { readonly run: WranglerD1; readonly commands: string[] } {
  const db = new DatabaseSync(":memory:");
  for (const migration of MIGRATIONS) for (const sql of migration.statements) db.exec(sql);
  const commands: string[] = [];
  const run: WranglerD1 = async (sql) => {
    commands.push(sql);
    try {
      const results = db.prepare(sql).all();
      const changes = Number(db.prepare("SELECT changes() AS changes").get()?.["changes"] ?? 0);
      return JSON.stringify([{ results, success: true, meta: { changes } }]);
    } catch (error) {
      return JSON.stringify({
        error: {
          text: "A request to the Cloudflare API failed.",
          notes: [{ text: String(error) }],
        },
      });
    }
  };
  return { run, commands };
}

test("the store over Wrangler reads and writes rows exactly as the Worker's store does", async () => {
  const { run, commands } = wranglerDatabase();
  const store = d1EngineStore(wranglerDriver(run));
  const entry = entryRow({
    source: "changelog",
    title: 'It\'s "quoted" — 中文 ?1',
    facts: { notes: "line\nwith 'quotes' and ?2" },
    reread: { model: DEEPSEEK, delivery: "send", requestedAt: 5, revision: 1 },
  });
  assert.equal(await store.insertEntry(entry), true);
  assert.deepEqual(await store.getEntry(entry.id), entry);
  assert.equal(await store.updateEntry({ ...entry, version: 2, reread: null }), true);
  assert.equal(await store.updateEntry({ ...entry, version: 2 }), false, "a stale version");
  assert.equal((await store.getEntry(entry.id))?.reread, null);
  assert.ok(commands.every((sql) => !/\?\d/u.test(sql.replaceAll(/'(?:[^']|'')*'/gu, ""))));
  await assert.rejects(
    store.claimNextDelivery("changelog>news", { now: 1, paceMs: 0 }),
    { code: "internal" },
    "no batch over Wrangler",
  );
});

test("an error Wrangler reports, or an answer it cannot give, fails the statement", async () => {
  const broken = d1EngineStore(wranglerDriver(async () => "not json"));
  await assert.rejects(broken.getEntry(ID), { code: "upstream_unavailable" });
  const refused = d1EngineStore(
    wranglerDriver(async () =>
      JSON.stringify({ error: { text: "A request failed.", notes: [{ text: "no such table" }] } }),
    ),
  );
  await assert.rejects(refused.getEntry(ID), {
    code: "upstream_rejected",
    message: /no such table/u,
  });
});

interface Console {
  readonly deps: RereadDeps;
  readonly lines: string[];
  readonly asked: string[];
}

function console(store: RereadDeps["store"], answer: boolean, now = OFFLINE_EPOCH): Console {
  const lines: string[] = [];
  const asked: string[] = [];
  return {
    lines,
    asked,
    deps: {
      store,
      deployment: composition(),
      migrations: async () => ({ missing: [], unknown: [] }),
      now: () => now,
      print: (line) => lines.push(line),
      confirm: async (question) => {
        asked.push(question);
        return answer;
      },
    },
  };
}

const args = (ids: readonly string[], extra: Partial<RereadArgs> = {}): RereadArgs => ({
  ids,
  options: { model: null, delivery: "auto" },
  check: false,
  yes: false,
  ...extra,
});

async function seeded(): Promise<{ store: RereadDeps["store"]; entries: Entry[] }> {
  const store = d1EngineStore(wranglerDriver(wranglerDatabase().run));
  const entries = [
    entryRow({ source: "changelog", key: "a", status: "discarded", outcome: "discard" }),
    entryRow({ source: "changelog", key: "b", status: "listed", outcome: "timeline", listedAt: 1 }),
  ];
  for (const entry of entries) await store.insertEntry(entry);
  return { store, entries };
}

test("the command shows what it will do, and writes nothing unless the operator says yes", async () => {
  const { store, entries } = await seeded();
  const ids = entries.map((entry) => entry.id);
  const declined = console(store, false);
  assert.equal(await rereadCommand(declined.deps, args(ids)), 1);
  assert.equal(declined.asked.length, 1);
  assert.ok(declined.lines.includes("Nothing was written."));
  assert.ok(declined.lines.some((line) => line.includes("will: read revision 2")));
  assert.ok(declined.lines.some((line) => line.includes("finds nothing, the listed article")));
  assert.ok(declined.lines.some((line) => line.includes("the page shows the new article")));
  for (const entry of entries) assert.deepEqual(await store.getEntry(entry.id), entry);

  const accepted = console(store, true);
  const pinned = args(ids, { options: { model: DEEPSEEK, delivery: "skip" } });
  assert.equal(await rereadCommand(accepted.deps, pinned), 0);
  for (const entry of entries) {
    const stored = await store.getEntry(entry.id);
    assert.equal(stored?.status, "queued");
    assert.equal(stored?.revision, 2);
    assert.deepEqual(stored?.reread, {
      model: DEEPSEEK,
      delivery: "skip",
      requestedAt: OFFLINE_EPOCH,
      revision: 2,
    });
  }
  assert.ok(accepted.lines.some((line) => line.includes("--check")));
});

test("--check and --yes: one only looks, the other does not ask", async () => {
  const { store, entries } = await seeded();
  const ids = entries.map((entry) => entry.id);
  const looking = console(store, true);
  assert.equal(await rereadCommand(looking.deps, args(ids, { check: true })), 0);
  assert.equal(looking.asked.length, 0);
  assert.ok(!looking.lines.some((line) => line.includes("will:")));
  for (const entry of entries) assert.deepEqual(await store.getEntry(entry.id), entry);

  const sure = console(store, false);
  assert.equal(await rereadCommand(sure.deps, args(ids, { yes: true })), 0);
  assert.equal(sure.asked.length, 0);
  assert.equal((await store.getEntry(ids[0] ?? ""))?.status, "queued");
});

test("one entry that cannot be re-read stops the whole command before anything is written", async () => {
  const { store, entries } = await seeded();
  const reading = entryRow({ source: "changelog", key: "c", status: "reading", wakeAt: 9 });
  const stray = entryRow({ source: "x", key: "d", status: "listed", outcome: "timeline" });
  await store.insertEntry(reading);
  await store.insertEntry(stray);
  for (const extra of [reading.id, stray.id, fakeHash("missing")]) {
    const out = console(store, true);
    const ids = [...entries.map((entry) => entry.id), extra];
    assert.equal(await rereadCommand(out.deps, args(ids, { yes: true })), 1);
    assert.ok(out.lines.includes("Nothing was written."), extra);
    assert.equal(out.asked.length, 0);
    for (const entry of entries) assert.deepEqual(await store.getEntry(entry.id), entry);
  }
});

test("a database whose migrations differ from the checkout's stops the command before any read", async () => {
  const { store, entries } = await seeded();
  const ids = entries.map((entry) => entry.id);
  const out = console(store, true);
  const gap = { missing: ["0005_reread"], unknown: ["0006_later"] };
  const behind = { ...out.deps, migrations: async () => gap };
  assert.equal(await rereadCommand(behind, args(ids, { yes: true })), 1);
  assert.deepEqual(out.lines, [
    "The database lacks the migrations 0005_reread: deploy the code that carries them first.",
    "The database has migrations this checkout does not know, 0006_later: update the checkout.",
    "Nothing was read or written.",
  ]);
  for (const entry of entries) assert.deepEqual(await store.getEntry(entry.id), entry);
});

test("the plan says per route what the mode will do with the message already posted", () => {
  const route = composition().routes[0];
  assert.ok(route !== undefined);
  const entry = entryRow({
    source: "changelog",
    tags: ["stablyai/orca"],
    firstSeenAt: OFFLINE_EPOCH,
    publishedAt: OFFLINE_EPOCH,
  });
  const sent = {
    id: fakeHash("d"),
    entryId: entry.id,
    output: "news",
    route: "changelog>news",
    tier: 2 as const,
    state: "sent" as const,
    skippedReason: null,
    attempts: 1,
    notBefore: null,
    expiresAt: OFFLINE_EPOCH + 1,
    dryRun: false,
    providerMessageId: "1234",
    lastErrorCode: null,
    createdAt: OFFLINE_EPOCH,
    updatedAt: OFFLINE_EPOCH,
    reread: null,
  };
  const at = OFFLINE_EPOCH + 60_000;
  const second = /auto never posts a second one/u;
  const marked = /posts a new message marked as updated; the earlier one stays$/u;
  const firstPost = /posts a new message$/u;
  assert.match(predict(entry, route, null, "auto", at), firstPost);
  assert.match(predict(entry, route, null, "send", at), firstPost);
  const repost = { readingId: fakeHash("r"), mode: "send" as const, updated: true };
  const reached = [
    sent,
    { ...sent, state: "unknown" as const, providerMessageId: null },
    ...(["expired", "failed", "unknown"] as const).map((state) => ({
      ...sent,
      state,
      providerMessageId: null,
      reread: repost,
    })),
    { ...sent, dryRun: true, providerMessageId: null, reread: repost },
  ];
  for (const stored of reached) {
    assert.match(predict(entry, route, stored, "auto", at), second, stored.state);
    assert.match(predict(entry, route, stored, "send", at), marked, stored.state);
  }
  for (const stored of [
    { ...sent, state: "expired" as const, providerMessageId: null },
    { ...sent, state: "failed" as const, providerMessageId: null },
    { ...sent, dryRun: true, providerMessageId: null },
    { ...sent, state: "skipped" as const, skippedReason: "below_tier" as const },
  ]) {
    assert.match(predict(entry, route, stored, "auto", at), firstPost, stored.state);
  }
  assert.match(predict(entry, route, sent, "skip", at), /skip/u);
  assert.match(predict(entry, route, { ...sent, state: "pending" }, "send", at), /under way/u);
  const late = at + 25 * 3_600_000;
  assert.match(predict(entry, route, null, "auto", late), /deadline passed .*--delivery send/u);
  assert.match(predict(entry, route, sent, "send", late), marked);
});

// The saved Orca release reads as nothing, as the one production read did, until `fixed`.
interface Flaky {
  fixed: boolean;
  readonly targets: (string | undefined)[];
}

function flakyOrca(flaky: Flaky) {
  return (offline: Llm): Llm => ({
    object(request) {
      if (request.prompt.includes("stablyai/orca")) {
        flaky.targets.push(request.target);
        if (!flaky.fixed) {
          return Promise.resolve({
            value: request.schema.parse({ summary: "Nothing.", points: [], impact: 0 }),
            model: GLM,
            usage: null,
          });
        }
      }
      return offline.object(request);
    },
  });
}

async function orcaOf(run: OfflineRun): Promise<Entry> {
  const id = await entryId("changelog", "github/stablyai/orca/v1.4.284");
  return (await run.platform.store.getEntry(id)) ?? assert.fail("no Orca entry");
}

const panelLinks = (html: string, id: string): boolean =>
  html.includes(`<a class="figure-row" href="/e/${id}">`);

test("end to end: a release read as nothing is re-read, listed, linked on the panel and posted, then posted once more as updated", async () => {
  const flaky: Flaky = { fixed: false, targets: [] };
  const run = offlineRun({ sources: ["changelog"], model: flakyOrca(flaky) });
  await run.minutes(90);
  const nothing = await orcaOf(run);
  assert.equal(nothing.status, "discarded");
  assert.equal(nothing.origin.icon, ICONS.orca);
  assert.equal(flaky.targets.length, 2, "the read asked again before settling on nothing");
  assert.ok(!panelLinks((await run.page("/")).html, nothing.id));
  const newsPosts = () =>
    run.fetch.calls.filter((call) =>
      call.url.startsWith(`${WEBHOOKS.news.replace("/api/webhooks/", "/api/v10/webhooks/")}?`),
    );
  const posts = (): number => newsPosts().length;
  const sentBefore = posts();

  flaky.fixed = true;
  const out = console(run.platform.store, true, run.platform.clock.now());
  const asked = parse([
    "--model",
    "deepseek/deepseek-v4.1-flash",
    `${SITE_ORIGIN}/e/${nothing.id}`,
  ]);
  assert.ok(asked !== null);
  assert.equal(await rereadCommand({ ...out.deps, deployment: run.deployment }, asked), 0);
  await run.minutes(15);

  const listed = await orcaOf(run);
  assert.equal(listed.status, "listed");
  assert.equal(listed.outcome, "notify");
  assert.deepEqual(flaky.targets.slice(2), [DEEPSEEK]);
  const reading = await run.platform.store.getReading(listed.readingId ?? "");
  assert.ok(reading?.document !== null && reading?.document !== undefined);
  assert.ok(panelLinks((await run.page("/")).html, listed.id), "the panel links the release");
  assert.equal((await run.page(`/e/${listed.id}`)).status, 200);
  assert.equal(posts(), sentBefore + 1, "posted once");
  const [posted] = await run.platform.store.listDeliveries(listed.id);
  assert.equal(posted?.state, "sent");
  assert.equal(posted?.providerMessageId, "1000");

  // A second re-read with auto leaves the posted message alone.
  const quiet = console(run.platform.store, true, run.platform.clock.now());
  const auto = parse(["--yes", listed.id]);
  assert.ok(auto !== null);
  assert.equal(await rereadCommand({ ...quiet.deps, deployment: run.deployment }, auto), 0);
  assert.ok(quiet.lines.some((line) => line.includes("auto never posts a second one")));
  await run.minutes(15);
  assert.equal(posts(), sentBefore + 1, "no second post");

  // A third, after the route's deadline and asked to send, posts once more, marked as updated.
  run.platform.clock.advance(30 * 3_600_000);
  const again = console(run.platform.store, true, run.platform.clock.now());
  const send = parse(["--delivery", "send", "--yes", listed.id]);
  assert.ok(send !== null);
  assert.equal(await rereadCommand({ ...again.deps, deployment: run.deployment }, send), 0);
  assert.ok(again.lines.some((line) => line.includes("marked as updated; the earlier one stays")));
  await run.minutes(15);
  assert.equal(posts(), sentBefore + 2);
  const body = JSON.parse(newsPosts().at(-1)?.init?.body ?? "") as { content?: string };
  assert.equal(body.content, "🔄 内容已更新");
  await run.minutes(60);
  assert.equal(posts(), sentBefore + 2, "posted once per reading");
  assert.ok(run.fetch.calls.every((call) => call.init?.method !== "PATCH"));
});
