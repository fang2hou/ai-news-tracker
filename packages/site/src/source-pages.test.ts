import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId } from "@tracker/engine";
import type { PageContext, Source, SourcePage } from "@tracker/engine";
import { manualClock, memorySourceState, memoryStore } from "@tracker/engine/memory";
import {
  TEST_EPOCH,
  deliveryRow,
  entryRow,
  fakeHash,
  recordingLogger,
} from "@tracker/engine/testing";
import { AppError, sha256Hex } from "@tracker/kernel";
import { pack } from "@tracker/locale";
import { html, pageStylesheet, stylesheet, toSafeHtml } from "@tracker/ui";

import { CONTENT_SECURITY_POLICY } from "./headers.ts";
import { createSite } from "./site.ts";
import type { SiteOptions } from "./site.ts";

const ORIGIN = "https://news.example.org";
const SECRET = "sk-live-0123456789";

function source(
  id: string,
  pages?: Readonly<Record<string, SourcePage>>,
): Source<unknown, unknown> {
  return {
    id,
    pollEveryMinutes: 5,
    facts: { parse: (value: unknown) => value } as never,
    judgment: { parse: (value: unknown) => value } as never,
    rule: { id: `${id}.rule`, version: "1" },
    title: { en: id, ja: id, "zh-CN": id },
    read: () => Promise.reject(new AppError("internal", "not read here")),
    decide: () => ({ outcome: "timeline", reasons: [] }),
    ...(pages === undefined ? {} : { pages }),
  };
}

function plainPage(title: string, text: string, nav?: SourcePage["nav"]): SourcePage {
  return {
    ...(nav === undefined ? {} : { nav }),
    render: async () => ({ title, html: await toSafeHtml(html`<p class="probe">${text}</p>`) }),
  };
}

const NAV = { en: "Trend board", ja: "トレンド", "zh-CN": "热榜" } as const;

// `withoutState` leaves the state reader out.
function site(overrides: Partial<SiteOptions> = {}, withoutState = false) {
  const clock = manualClock(TEST_EPOCH);
  return createSite({
    store: memoryStore(),
    locale: pack("en"),
    siteOrigin: ORIGIN,
    clock,
    ...(withoutState ? {} : { state: memorySourceState(clock) }),
    sources: [
      source("alpha", {
        trend: plainPage("Alpha trend", "alpha body", NAV),
        quiet: plainPage("Quiet", "q"),
      }),
      source("beta"),
    ],
    ...overrides,
  });
}

async function get(
  handler: (request: Request) => Promise<Response>,
  path: string,
  method = "GET",
): Promise<{ readonly response: Response; readonly body: string }> {
  const response = await handler(new Request(new URL(path, ORIGIN), { method }));
  return { response, body: await response.text() };
}

function assertSecure(response: Response): void {
  assert.equal(response.headers.get("content-security-policy"), CONTENT_SECURITY_POLICY);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
}

const navLinks = (body: string): string[] =>
  [...body.matchAll(/<a href="([^"]+)"\s*(aria-current="page")?\s*>([^<]*)<\/a\s*>/gu)]
    .filter((m) => !(m[1] ?? "").startsWith("#"))
    .map((m) => `${m[1]} ${m[3]}${m[2] === undefined ? "" : " *"}`);

test("a source page is served at /s/<source>/<page> inside the shared layout", async () => {
  const { response, body } = await get(site(), "/s/alpha/trend");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(
    response.headers.get("cache-control"),
    "public, max-age=60, stale-while-revalidate=300",
  );
  assertSecure(response);
  assert.ok(body.includes(`<title>Alpha trend · AI News Tracker</title>`));
  assert.ok(body.includes(`<link rel="canonical" href="${ORIGIN}/s/alpha/trend" />`));
  assert.ok(
    body.includes(
      `<main id="main" class="wrap" tabindex="-1"><p class="probe">alpha body</p></main>`,
    ),
  );
  assert.doesNotMatch(body, /<script|<style|style="|\son[a-z]+=/u);

  const quiet = await get(site(), "/s/alpha/quiet");
  assert.equal(quiet.response.status, 200);
  assert.ok(quiet.body.includes(`<p class="probe">q</p>`));
});

test("pages that declare nav get a navigation entry in the deployment's locale, marked current on their page", async () => {
  assert.deepEqual(navLinks((await get(site(), "/")).body), [
    "/ Timeline *",
    "/s/alpha/trend Trend board",
    "/status Status",
  ]);
  assert.deepEqual(navLinks((await get(site(), "/s/alpha/trend")).body), [
    "/ Timeline",
    "/s/alpha/trend Trend board *",
    "/status Status",
  ]);
  assert.deepEqual(navLinks((await get(site(), "/s/alpha/quiet")).body), [
    "/ Timeline",
    "/s/alpha/trend Trend board",
    "/status Status",
  ]);
  const ja = await get(site({ locale: pack("ja") }), "/status");
  assert.deepEqual(navLinks(ja.body), [
    "/ タイムライン",
    "/s/alpha/trend トレンド",
    "/status 稼働状況 *",
  ]);
});

test("an unknown source, an unknown page and near misses are 404 pages", async () => {
  const handler = site();
  for (const path of [
    "/s/gamma/trend",
    "/s/beta/trend",
    "/s/alpha/missing",
    "/s/alpha/constructor",
    "/s/alpha/__proto__",
    "/s/alpha/toString",
    "/s/alpha/trend/",
    "/s/alpha/Trend",
    "/s/alpha",
    "/s/",
    "/s/alpha/trend/x",
  ]) {
    const { response, body } = await get(handler, path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("cache-control"), "public, max-age=60");
    assertSecure(response);
    assert.ok(body.includes("This item couldn’t be found."), path);
  }
});

test("a page that throws gives the generic error page and leaks nothing", async () => {
  const logger = recordingLogger();
  const failing: SourcePage = {
    render: () =>
      Promise.reject(new AppError("upstream_unavailable", `connect 10.0.0.7 with ${SECRET}`)),
  };
  const crashing: SourcePage = {
    render: () => {
      throw new TypeError(`Cannot read ${SECRET}`);
    },
  };
  const handler = site({ logger, sources: [source("alpha", { failing, crashing })] });
  for (const path of ["/s/alpha/failing", "/s/alpha/crashing"]) {
    const { response, body } = await get(handler, path);
    assert.equal(response.status, 500, path);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assertSecure(response);
    assert.match(body, /<h1>This page is temporarily unavailable\. Try again later\.<\/h1>/u);
    assert.doesNotMatch(body, /10\.0\.0\.7|sk-live|upstream_unavailable|TypeError|Error:/u);
  }
  assert.deepEqual(
    logger.records.map((record) => [record.event, record.fields["path"], record.fields["code"]]),
    [
      ["site.request_failed", "/s/alpha/failing", "upstream_unavailable"],
      ["site.request_failed", "/s/alpha/crashing", "unexpected"],
    ],
  );
});

test("HEAD answers a source page without a body and other methods are refused", async () => {
  const head = await get(site(), "/s/alpha/trend", "HEAD");
  assert.equal(head.response.status, 200);
  assert.equal(head.body, "");
  assertSecure(head.response);
  const post = await get(site(), "/s/alpha/trend", "POST");
  assert.equal(post.response.status, 405);
  assertSecure(post.response);
});

test("a page reads only its own source's state and entries, and gets nothing that writes", async () => {
  const clock = manualClock(TEST_EPOCH);
  const store = memoryStore();
  const state = memorySourceState(clock);
  await state("alpha").put("meta", "board", { n: 1 });
  await state("beta").put("meta", "board", { n: 2 });
  const own = entryRow({ source: "alpha", key: "42", id: await entryId("alpha", "42") });
  const other = entryRow({ source: "beta", key: "42", id: await entryId("beta", "42") });
  await store.insertEntry(own);
  await store.insertEntry(other);
  await store.insertDelivery(deliveryRow({ id: fakeHash("d-own"), entryId: own.id }));
  await store.insertDelivery(deliveryRow({ id: fakeHash("d-other"), entryId: other.id }));

  let seen: PageContext | undefined;
  const results: unknown[] = [];
  const probe: SourcePage = {
    async render(ctx, request) {
      seen = ctx;
      results.push(
        request.url.searchParams.get("q"),
        ctx.now(),
        ctx.timeZone,
        ctx.locale.id,
        (await ctx.state.get("meta", "board"))?.value,
        (await ctx.state.list("meta")).map((row) => row.key),
        (await ctx.entries.get("42"))?.id,
        await ctx.entries.get("43"),
        (await ctx.entries.deliveries("42")).map((row) => row.id),
      );
      return { title: "Probe", html: await toSafeHtml(html`ok`) };
    },
  };
  const handler = createSite({
    store,
    locale: pack("ja"),
    siteOrigin: ORIGIN,
    clock,
    timeZone: "Asia/Tokyo",
    state,
    sources: [source("alpha", { probe }), source("beta")],
  });
  assert.equal((await get(handler, "/s/alpha/probe?q=1")).response.status, 200);
  assert.deepEqual(results, [
    "1",
    TEST_EPOCH,
    "Asia/Tokyo",
    "ja",
    { n: 1 },
    ["board"],
    own.id,
    null,
    [fakeHash("d-own")],
  ]);
  assert.ok(seen !== undefined);
  assert.deepEqual(Object.keys(seen).toSorted(), [
    "entries",
    "locale",
    "log",
    "now",
    "state",
    "timeZone",
  ]);
  assert.deepEqual(Object.keys(seen.state).toSorted(), ["get", "list"]);
  assert.deepEqual(Object.keys(seen.entries).toSorted(), ["deliveries", "get"]);
  assert.ok(!("put" in seen.state) && !("delete" in seen.state));
  assert.ok(Object.isFrozen(seen) && Object.isFrozen(seen.state) && Object.isFrozen(seen.entries));
});

const hrefOf = (body: string): string =>
  /<link rel="stylesheet" href="([^"]+)" \/>/u.exec(body)?.[1] ?? assert.fail("no stylesheet");

test("the page stylesheet is added only when a source mounts a page", async () => {
  const withPages = site();
  const href = hrefOf((await get(withPages, "/")).body);
  const combined = `${stylesheet}${pageStylesheet}`;
  assert.equal(href, `/assets/site.${(await sha256Hex(combined)).slice(0, 16)}.css`);
  assert.equal((await get(withPages, href)).body, combined);

  const without = site({ sources: [source("beta")] }, true);
  const plain = hrefOf((await get(without, "/")).body);
  assert.equal(plain, `/assets/site.${(await sha256Hex(stylesheet)).slice(0, 16)}.css`);
  assert.equal((await get(without, plain)).body, stylesheet);
  assert.equal((await get(without, "/s/beta/trend")).response.status, 404);
});

test("pages need a state reader and slug names, each mounted once", () => {
  const page = plainPage("P", "p");
  assert.throws(() => site({}, true), { code: "invalid_config" });
  for (const name of ["Trend", "has space", "x/y", "", "1st"]) {
    assert.throws(
      () => site({ sources: [source("alpha", { [name]: page })] }),
      { code: "invalid_config" },
      name,
    );
  }
  assert.throws(() => site({ sources: [source("Alpha", { trend: page })] }), {
    code: "invalid_config",
  });
  assert.throws(
    () => site({ sources: [source("alpha", { trend: page }), source("alpha", { trend: page })] }),
    { code: "invalid_config" },
  );
});
