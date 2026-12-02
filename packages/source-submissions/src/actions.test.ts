import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId } from "@tracker/engine";
import type { ActionContext, Entry, EntrySeed, Identity } from "@tracker/engine";
import { manualClock, memorySecrets, memorySourceState } from "@tracker/engine/memory";
import { TEST_EPOCH, entryRow, recordingLogger, testLocale } from "@tracker/engine/testing";
import type { RecordingLogger } from "@tracker/engine/testing";

import { forceAction } from "./actions/force.ts";
import { submitAction } from "./actions/submit.ts";
import { parseConfig } from "./config.ts";
import type { SubmissionsOptions } from "./config.ts";
import type { Facts } from "./facts.ts";
import { recentSubmissions } from "./recent.ts";

const ORIGIN = "https://news.example.org";
const PASSPHRASE = "correct horse battery";
const SATO: Identity = { id: "id-sato-0001", name: "佐藤" };
const PASSPHRASE_DEPLOYMENT: SubmissionsOptions = {
  access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" },
};

interface Fake {
  readonly ctx: ActionContext<Facts>;
  readonly proposed: EntrySeed<Facts>[];
  readonly promoted: { key: string; by: Identity }[];
  readonly entries: Map<string, Entry<Facts>>;
  readonly log: RecordingLogger;
  readonly clock: ReturnType<typeof manualClock>;
}

// The context the engine would build, with entries in a map.
function fake(identity: Identity | null, secrets: Record<string, string> = {}): Fake {
  const clock = manualClock(TEST_EPOCH);
  const entries = new Map<string, Entry<Facts>>();
  const proposed: EntrySeed<Facts>[] = [];
  const promoted: { key: string; by: Identity }[] = [];
  const log = recordingLogger();
  const ctx: ActionContext<Facts> = {
    now: () => clock.now(),
    locale: testLocale("ja"),
    log,
    siteOrigin: ORIGIN,
    sitePath: (path) => path,
    state: memorySourceState(clock)("submissions"),
    secrets: memorySecrets(secrets),
    identity,
    entries: {
      async propose(seed) {
        proposed.push(seed);
        const known = entries.get(seed.key);
        if (known !== undefined) return { created: false, entry: known };
        const entry: Entry<Facts> = {
          ...entryRow({
            source: "submissions",
            key: seed.key,
            id: await entryId("submissions", seed.key),
          }),
          ...seed,
        };
        entries.set(seed.key, entry);
        return { created: true, entry };
      },
      get: async (key) => entries.get(key) ?? null,
      reading: async () => null,
      async promote(key, by) {
        promoted.push({ key, by });
        return entries.has(key);
      },
    },
  };
  return { ctx, proposed, promoted, entries, log, clock };
}

function form(fields: Record<string, string>, method = "POST"): Request {
  return new Request(`${ORIGIN}/s/submissions/submit`, {
    method,
    headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
    body: new URLSearchParams(fields).toString(),
  });
}

function location(response: Response): URL {
  assert.equal(response.status, 303);
  return new URL(response.headers.get("location") ?? "", ORIGIN);
}

const submit = (options: SubmissionsOptions = PASSPHRASE_DEPLOYMENT) =>
  submitAction(parseConfig(options));
const secrets = { SUBMISSIONS_PASSPHRASE: PASSPHRASE };

test("a submission with the passphrase is proposed under its kept address and the page comes back showing it", async () => {
  const { ctx, proposed } = fake(null, secrets);
  const response = await submit().handle(
    ctx,
    form({
      url: "https://Blog.Example.com/posts/agents?utm_source=x#top",
      note: "  測定の数字が出ています  ",
      passphrase: PASSPHRASE,
    }),
  );
  const kept = "https://blog.example.com/posts/agents";
  const id = await entryId("submissions", kept);
  const back = location(response);
  assert.equal(back.pathname, "/s/submissions/");
  assert.equal(back.searchParams.get("url"), kept);
  assert.equal(back.hash, `#s-${id.slice(0, 16)}`);
  assert.deepEqual(proposed, [
    {
      key: kept,
      url: kept,
      title: kept,
      publishedAt: null,
      tags: [],
      facts: { note: "測定の数字が出ています", submitter: null },
      origin: { name: "blog.example.com", icon: null },
      figure: null,
    },
  ]);
  assert.deepEqual(await recentSubmissions(ctx.state, 10), [{ key: kept, at: TEST_EPOCH }]);
});

test("on a site mounted under a path, every action sends the reader back under it", async () => {
  const { ctx: root } = fake({ id: "id-editor-0001", name: "編集者" }, secrets);
  const ctx = { ...root, sitePath: (path: string) => `/news${path}` };
  const kept = "https://blog.example.com/posts/agents";
  const sent = location(await submit().handle(ctx, form({ url: kept, passphrase: PASSPHRASE })));
  assert.equal(sent.pathname, "/news/s/submissions/");
  assert.equal(sent.searchParams.get("url"), kept);
  const refused = location(await submit().handle(ctx, form({ url: kept, passphrase: "wrong" })));
  assert.equal(refused.pathname, "/news/s/submissions/");
  assert.equal(refused.searchParams.get("error"), "passphrase");
  const forced = location(await forceAction().handle(ctx, form({ url: kept })));
  assert.equal(forced.pathname, "/news/s/submissions/");
});

test("the same link again is not proposed as new, is not remembered twice, and shows the first", async () => {
  const { ctx, clock } = fake(null, secrets);
  const action = submit();
  await action.handle(ctx, form({ url: "https://blog.example.com/a", passphrase: PASSPHRASE }));
  clock.advance(60_000);
  const again = await action.handle(
    ctx,
    form({ url: "https://blog.example.com/a#again", note: "もう一度", passphrase: PASSPHRASE }),
  );
  assert.equal(location(again).searchParams.get("url"), "https://blog.example.com/a");
  assert.deepEqual(await recentSubmissions(ctx.state, 10), [
    { key: "https://blog.example.com/a", at: TEST_EPOCH },
  ]);
});

test("a wrong or missing passphrase, a missing secret, or a link that is not a public page proposes nothing", async () => {
  const cases: readonly [Record<string, string>, Record<string, string>, string][] = [
    [{ url: "https://blog.example.com/a", passphrase: "wrong" }, secrets, "passphrase"],
    [{ url: "https://blog.example.com/a" }, secrets, "passphrase"],
    [{ url: "https://blog.example.com/a", passphrase: PASSPHRASE }, {}, "unavailable"],
    [{ url: "http://localhost:8080/", passphrase: PASSPHRASE }, secrets, "url"],
    [{ url: "not a link", passphrase: PASSPHRASE }, secrets, "url"],
  ];
  for (const [fields, held, error] of cases) {
    const { ctx, proposed, log } = fake(null, held);
    const back = location(await submit().handle(ctx, form(fields)));
    assert.equal(back.searchParams.get("error"), error, JSON.stringify(fields));
    assert.equal(back.searchParams.get("url"), fields["url"]);
    assert.deepEqual(proposed, []);
    assert.deepEqual(await recentSubmissions(ctx.state, 10), []);
    assert.equal(
      log.records.some((record) => record.event === "submissions.passphrase_missing"),
      error === "unavailable",
    );
  }
});

test("an identity deployment takes submissions only from identified requests, under the submitter's name", async () => {
  const action = submit({ access: "identity" });
  const nobody = fake(null);
  const refused = location(
    await action.handle(nobody.ctx, form({ url: "https://blog.example.com/a" })),
  );
  assert.equal(refused.searchParams.get("error"), "unavailable");
  assert.deepEqual(nobody.proposed, []);

  const sato = fake(SATO);
  await action.handle(sato.ctx, form({ url: "https://blog.example.com/a", passphrase: "ignored" }));
  assert.deepEqual(sato.proposed[0]?.facts, { note: null, submitter: SATO });
});

test("a note longer than the form allows, or a method other than POST, is refused", async () => {
  const { ctx, proposed } = fake(null, secrets);
  const long = await submit().handle(
    ctx,
    form({ url: "https://blog.example.com/a", note: "あ".repeat(4001), passphrase: PASSPHRASE }),
  );
  assert.equal(long.status, 400);
  const put = await submit().handle(ctx, form({ url: "https://blog.example.com/a" }, "PUT"));
  assert.equal(put.status, 405);
  assert.deepEqual(proposed, []);
});

test("the recent list keeps the newest submissions up to its limit", async () => {
  const { ctx, clock } = fake(null, secrets);
  const action = submit({ ...PASSPHRASE_DEPLOYMENT, recentLimit: 3 });
  for (let index = 1; index <= 5; index += 1) {
    clock.advance(1000);
    await action.handle(
      ctx,
      form({ url: `https://blog.example.com/${index}`, passphrase: PASSPHRASE }),
    );
  }
  assert.deepEqual(
    (await recentSubmissions(ctx.state, 10)).map((row) => row.key),
    ["https://blog.example.com/5", "https://blog.example.com/4", "https://blog.example.com/3"],
  );
});

test("force needs an identity: without one it is refused and nothing is promoted", async () => {
  const kept = "https://blog.example.com/a";
  const nobody = fake(null);
  const refused = await forceAction().handle(nobody.ctx, form({ url: kept }));
  assert.equal(refused.status, 403);
  assert.deepEqual(nobody.promoted, []);

  const sato = fake(SATO);
  await sato.ctx.entries.propose({
    key: kept,
    url: kept,
    title: kept,
    publishedAt: null,
    tags: [],
    facts: { note: null, submitter: null },
    origin: { name: "blog.example.com", icon: null },
    figure: null,
  });
  const back = location(await forceAction().handle(sato.ctx, form({ url: `${kept}#card` })));
  assert.deepEqual(sato.promoted, [{ key: kept, by: SATO }]);
  assert.equal(back.searchParams.get("url"), kept);
  assert.equal(back.hash, `#s-${(await entryId("submissions", kept)).slice(0, 16)}`);
  assert.equal((await forceAction().handle(sato.ctx, form({ url: "javascript:x" }))).status, 400);
});
