import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  ActionContext,
  Identity,
  PageContext,
  Source,
  SourceAction,
  SourcePage,
} from "@tracker/engine";
import { manualClock, memorySourceState, memoryStore } from "@tracker/engine/memory";
import { TEST_EPOCH, recordingLogger } from "@tracker/engine/testing";
import { AppError } from "@tracker/kernel";
import { pack } from "@tracker/locale";
import { html, toSafeHtml } from "@tracker/ui";

import { CONTENT_SECURITY_POLICY } from "./headers.ts";
import { createSite } from "./site.ts";
import type { SiteOptions } from "./site.ts";
import { MAX_ACTION_BYTES } from "./write-boundary.ts";

const ORIGIN = "https://news.example.org";
const FORM = "application/x-www-form-urlencoded";
const JSON_TYPE = "application/json";
const SECRET = "not-a-real-secret-for-tests";

interface Call {
  readonly source: string;
  readonly identity: Identity | null;
  readonly method: string;
  readonly body: string;
  readonly type: string | null;
}

function source(
  id: string,
  parts: {
    readonly pages?: Readonly<Record<string, SourcePage>>;
    readonly actions?: Readonly<Record<string, SourceAction>>;
  } = {},
): Source<unknown, unknown> {
  return {
    id,
    pollEveryMinutes: null,
    facts: { parse: (value: unknown) => value } as never,
    judgment: { parse: (value: unknown) => value } as never,
    rule: { id: `${id}.rule`, version: "1" },
    title: { en: id, ja: id, "zh-CN": id },
    read: () => Promise.reject(new AppError("internal", "not read here")),
    decide: () => ({ outcome: "timeline", reasons: [] }),
    ...parts,
  };
}

// An action that records what reached it and answers with what it read.
function echo(calls: Call[], accepts: readonly string[] = [FORM]): SourceAction {
  return {
    accepts,
    async handle(ctx, request) {
      const body = await request.text();
      calls.push({
        source: ctx.log === undefined ? "" : "seen",
        identity: ctx.identity,
        method: request.method,
        body,
        type: request.headers.get("content-type"),
      });
      return new Response(`got ${body}`, {
        status: 201,
        headers: { "content-type": "text/plain", "cache-control": "public, max-age=600" },
      });
    },
  };
}

function plainPage(title: string, seen?: (ctx: PageContext) => void): SourcePage {
  return {
    render: async (ctx) => {
      seen?.(ctx);
      return { title, html: await toSafeHtml(html`<p class="probe">${title}</p>`) };
    },
  };
}

// A context with only what an action in these tests reads; the engine builds the real one.
function contexts(asked: { source: string; identity: Identity | null }[]) {
  return (sourceId: string, identity: Identity | null): ActionContext => {
    asked.push({ source: sourceId, identity });
    return {
      now: () => TEST_EPOCH,
      locale: pack("en"),
      log: recordingLogger(),
      siteOrigin: ORIGIN,
      sitePath: (path) => path,
      state: memorySourceState(manualClock(TEST_EPOCH))(sourceId),
      secrets: { get: () => Promise.reject(new AppError("secret_missing", "none")) },
      identity,
      entries: {
        propose: () => Promise.reject(new AppError("internal", "not here")),
        get: () => Promise.resolve(null),
        reading: () => Promise.resolve(null),
        promote: () => Promise.resolve(false),
      },
    };
  };
}

function setup(overrides: Partial<SiteOptions> = {}) {
  const calls: Call[] = [];
  const asked: { source: string; identity: Identity | null }[] = [];
  const log = recordingLogger();
  const handler = createSite({
    store: memoryStore(),
    locale: pack("en"),
    siteOrigin: ORIGIN,
    clock: manualClock(TEST_EPOCH),
    state: memorySourceState(manualClock(TEST_EPOCH)),
    logger: log,
    sources: [
      source("alpha", {
        pages: { "": plainPage("Alpha index"), trend: plainPage("Alpha trend") },
        actions: { submit: echo(calls), rpc: echo(calls, [JSON_TYPE]) },
      }),
      source("beta"),
    ],
    actions: contexts(asked),
    ...overrides,
  });
  return { handler, calls, asked, log };
}

function post(
  path: string,
  init: {
    readonly headers?: Record<string, string>;
    readonly body?: string | ReadableStream<Uint8Array> | null;
  } = {},
  method = "POST",
): Request {
  return new Request(new URL(path, ORIGIN), {
    method,
    headers: init.headers ?? {},
    body: init.body ?? null,
    ...(init.body instanceof ReadableStream ? { duplex: "half" } : {}),
  });
}

const form = (extra: Record<string, string> = {}) => ({
  "content-type": FORM,
  origin: ORIGIN,
  ...extra,
});

function assertSecure(response: Response): void {
  assert.equal(response.headers.get("content-security-policy"), CONTENT_SECURITY_POLICY);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
}

test("an action answers a same-origin form post at /s/<source>/<action>, never stored by a cache", async () => {
  const { handler, calls, asked } = setup();
  const response = await handler(post("/s/alpha/submit", { headers: form(), body: "url=x&n=1" }));
  assert.equal(response.status, 201);
  assert.equal(await response.text(), "got url=x&n=1");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assertSecure(response);
  assert.deepEqual(asked, [{ source: "alpha", identity: null }]);
  assert.deepEqual(calls, [
    { source: "seen", identity: null, method: "POST", body: "url=x&n=1", type: FORM },
  ]);
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    const other = await handler(post("/s/alpha/submit", { headers: form(), body: "m=1" }, method));
    assert.equal(other.status, 201, method);
  }
});

test("the write boundary refuses before the action runs and before the body is read", async () => {
  const { handler, calls, log } = setup();
  const cases: readonly [string, Request, number][] = [
    [
      "marked cross-site",
      post("/s/alpha/submit", { headers: form({ "sec-fetch-site": "cross-site" }), body: "a" }),
      403,
    ],
    [
      "another origin",
      post("/s/alpha/submit", { headers: form({ origin: "https://evil.example" }), body: "a" }),
      403,
    ],
    [
      "an opaque origin",
      post("/s/alpha/submit", { headers: form({ origin: "null" }), body: "a" }),
      403,
    ],
    [
      "a form without an origin",
      post("/s/alpha/submit", { headers: { "content-type": FORM }, body: "a" }),
      403,
    ],
    [
      "JSON from another origin",
      post("/s/alpha/rpc", {
        headers: { "content-type": JSON_TYPE, origin: "https://evil.example" },
        body: "{}",
      }),
      403,
    ],
    [
      "a type the action does not take",
      post("/s/alpha/submit", { headers: form({ "content-type": "text/plain" }), body: "a" }),
      415,
    ],
    [
      "JSON to the form",
      post("/s/alpha/submit", { headers: form({ "content-type": JSON_TYPE }), body: "{}" }),
      415,
    ],
    ["no type", post("/s/alpha/submit", { headers: { origin: ORIGIN }, body: "a" }), 415],
    [
      "a declared length over the cap",
      post("/s/alpha/submit", {
        headers: form({ "content-length": String(MAX_ACTION_BYTES + 1) }),
        body: "a",
      }),
      413,
    ],
    [
      "a body over the cap",
      post("/s/alpha/submit", { headers: form(), body: "a".repeat(MAX_ACTION_BYTES + 1) }),
      413,
    ],
  ];
  for (const [name, request, status] of cases) {
    const response = await handler(request);
    assert.equal(response.status, status, name);
    assert.equal(await response.text(), "", name);
    assert.equal(response.headers.get("cache-control"), "no-store", name);
    assertSecure(response);
  }
  assert.deepEqual(calls, []);
  assert.equal(
    log.records.filter((record) => record.event === "site.action_refused").length,
    cases.length,
  );
});

test("a body streamed without a length is counted as it arrives and cut off past the cap", async () => {
  const { handler, calls } = setup();
  const chunk = new Uint8Array(16 * 1024).fill(97);
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(chunk);
    },
  });
  const response = await handler(post("/s/alpha/submit", { headers: form(), body: endless }));
  assert.equal(response.status, 413);
  assert.ok(pulled <= MAX_ACTION_BYTES / chunk.byteLength + 2, String(pulled));
  assert.deepEqual(calls, []);

  const exact = await handler(
    post("/s/alpha/submit", { headers: form(), body: "b".repeat(MAX_ACTION_BYTES) }),
  );
  assert.equal(exact.status, 201);
});

test("JSON from a client that sends no origin reaches the action", async () => {
  const { handler, calls } = setup();
  const response = await handler(
    post("/s/alpha/rpc", {
      headers: { "content-type": "application/json; charset=utf-8" },
      body: '{"a":1}',
    }),
  );
  assert.equal(response.status, 201);
  assert.equal(calls[0]?.body, '{"a":1}');
  const sameOrigin = await handler(
    post("/s/alpha/rpc", { headers: { "content-type": JSON_TYPE, origin: ORIGIN }, body: "{}" }),
  );
  assert.equal(sameOrigin.status, 201);
});

test("GET and HEAD stay with pages: an action path answers 405, and posts elsewhere answer 405 as before", async () => {
  const { handler, calls } = setup();
  for (const method of ["GET", "HEAD"]) {
    const response = await handler(new Request(new URL("/s/alpha/rpc", ORIGIN), { method }));
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "POST");
    assertSecure(response);
  }
  for (const path of ["/", "/status", "/s/alpha/trend", "/s/alpha/", "/s/beta/submit", "/nope"]) {
    const response = await handler(post(path, { headers: form(), body: "a" }));
    assert.equal(response.status, 405, path);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
  }
  assert.deepEqual(calls, []);
});

test("under a base, actions and pages answer only below it; the origin check is unchanged", async () => {
  let seen: PageContext | undefined;
  const calls: Call[] = [];
  const { handler } = setup({
    siteOrigin: `${ORIGIN}/news`,
    sources: [
      source("alpha", {
        pages: {
          "": {
            ...plainPage("Alpha index", (ctx) => (seen = ctx)),
            nav: { en: "Alpha", ja: "Alpha", "zh-CN": "Alpha" },
          },
        },
        actions: { submit: echo(calls) },
      }),
    ],
  });
  const posted = await handler(post("/news/s/alpha/submit", { headers: form(), body: "a=1" }));
  assert.equal(posted.status, 201);
  const crossSite = await handler(
    post("/news/s/alpha/submit", { headers: form({ origin: "https://evil.example" }), body: "a" }),
  );
  assert.equal(crossSite.status, 403);
  const outside = await handler(post("/s/alpha/submit", { headers: form(), body: "a=2" }));
  assert.equal(outside.status, 405);
  assert.deepEqual(
    calls.map((call) => call.body),
    ["a=1"],
  );

  const index = await handler(new Request(new URL("/news/s/alpha/", ORIGIN)));
  assert.equal(index.status, 200);
  const body = await index.text();
  assert.match(body, /<a href="\/news\/s\/alpha\/" aria-current="page"\s*>Alpha<\/a/u);
  assert.match(body, /rel="canonical" href="https:\/\/news\.example\.org\/news\/s\/alpha\/"/u);
  assert.equal(seen?.sitePath("/e/x"), "/news/e/x");
  assert.equal((await handler(new Request(new URL("/s/alpha/", ORIGIN)))).status, 404);
});

test("an action that throws answers 500 and leaks nothing", async () => {
  const log = recordingLogger();
  const failing: SourceAction = {
    accepts: [FORM],
    handle: () => Promise.reject(new AppError("upstream_unavailable", `boom ${SECRET}`)),
  };
  const { handler } = setup({
    logger: log,
    sources: [source("alpha", { actions: { submit: failing } })],
  });
  const response = await handler(post("/s/alpha/submit", { headers: form(), body: "a" }));
  assert.equal(response.status, 500);
  assert.equal(await response.text(), "");
  assertSecure(response);
  assert.deepEqual(
    log.records.map((record) => [record.event, record.fields["path"], record.fields["code"]]),
    [["site.action_failed", "/s/alpha/submit", "upstream_unavailable"]],
  );
});

test("the platform's identity reaches the action; an invalid one or a failure to identify is nobody", async () => {
  const sato: Identity = { id: "id-sato-0001", name: "Sato" };
  const answers: (Identity | null | Error | object)[] = [
    sato,
    null,
    { id: "", name: "Nobody" },
    { id: "x", name: " padded " },
    new Error(`identity provider down ${SECRET}`),
  ];
  const log = recordingLogger();
  const { handler, calls } = setup({
    logger: log,
    identify: async () => {
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next as Identity | null;
    },
  });
  for (let index = 0; index < 5; index += 1) {
    await handler(post("/s/alpha/submit", { headers: form(), body: String(index) }));
  }
  assert.deepEqual(
    calls.map((call) => call.identity),
    [sato, null, null, null, null],
  );
  assert.deepEqual(
    log.records.map((record) => record.event),
    ["site.identity_invalid", "site.identity_invalid", "site.identify_failed"],
  );
});

test("a page rendered for someone identified is private; for nobody it is cached as before", async () => {
  let seen: Identity | null | undefined;
  const pages = { "": plainPage("Index", (ctx) => (seen = ctx.identity)) };
  const anonymous = setup({ sources: [source("alpha", { pages })] });
  const open = await anonymous.handler(new Request(new URL("/s/alpha/", ORIGIN)));
  assert.equal(open.status, 200);
  assert.equal(open.headers.get("cache-control"), "public, max-age=60, stale-while-revalidate=300");
  assert.equal(seen, null);

  const sato: Identity = { id: "sato", name: "Sato" };
  const known = setup({ sources: [source("alpha", { pages })], identify: async () => sato });
  const personal = await known.handler(new Request(new URL("/s/alpha/", ORIGIN)));
  assert.equal(personal.status, 200);
  assert.equal(personal.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(seen, sato);
  const head = await known.handler(new Request(new URL("/s/alpha/", ORIGIN), { method: "HEAD" }));
  assert.equal(head.headers.get("cache-control"), "private, no-store");
});

test("a source's index page is served at /s/<source>/ and can be in the navigation", async () => {
  const nav = { en: "Submit", ja: "投稿", "zh-CN": "投稿" } as const;
  const { handler } = setup({
    sources: [source("alpha", { pages: { "": { ...plainPage("Alpha index"), nav } } })],
  });
  const index = await handler(new Request(new URL("/s/alpha/", ORIGIN)));
  const body = await index.text();
  assert.equal(index.status, 200);
  assert.ok(body.includes(`<p class="probe">Alpha index</p>`));
  assert.ok(body.includes(`<link rel="canonical" href="${ORIGIN}/s/alpha/" />`));
  assert.match(body, /<a href="\/s\/alpha\/" aria-current="page"\s*>Submit<\/a/u);
  for (const path of ["/s/alpha", "/s/beta/", "/s/", "/s/alpha//"]) {
    assert.equal((await handler(new Request(new URL(path, ORIGIN)))).status, 404, path);
  }
});

test("actions are checked when the site is built", () => {
  const action = echo([]);
  const page = plainPage("P");
  for (const name of ["", "Submit", "has space", "x/y", "1st"]) {
    assert.throws(
      () => setup({ sources: [source("alpha", { actions: { [name]: action } })] }),
      { code: "invalid_config" },
      name,
    );
  }
  assert.throws(
    () =>
      setup({
        sources: [source("alpha", { pages: { submit: page }, actions: { submit: action } })],
      }),
    { code: "invalid_config" },
  );
  assert.throws(
    () =>
      createSite({
        store: memoryStore(),
        locale: pack("en"),
        siteOrigin: ORIGIN,
        clock: manualClock(TEST_EPOCH),
        sources: [source("alpha", { actions: { submit: action } })],
      }),
    { code: "invalid_config" },
  );
});
