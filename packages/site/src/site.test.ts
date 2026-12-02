import assert from "node:assert/strict";
import { test } from "node:test";

import type { Document, EngineStore, LocaleId, Tier } from "@tracker/engine";
import { manualClock, memoryStore } from "@tracker/engine/memory";
import {
  TEST_EPOCH,
  documentRow,
  entryRow,
  fakeHash,
  readingRow,
  recordingLogger,
} from "@tracker/engine/testing";
import { AppError, sha256Hex } from "@tracker/kernel";
import { pack } from "@tracker/locale";
import { fontFaces, script, stylesheet } from "@tracker/ui";

import { CONTENT_SECURITY_POLICY } from "./headers.ts";
import { createSite } from "./site.ts";
import type { SiteOptions } from "./site.ts";

const ORIGIN = "https://news.example.org";
const HOUR = 3_600_000;
const HOSTILE = `"><script>alert(1)</script><img src=x onerror=alert(2)>`;

interface Seed {
  readonly key: string;
  readonly listedAt?: number | null;
  readonly publishedAt?: number | null;
  readonly tier?: Tier | null;
  readonly document?: Document | null;
  readonly revision?: number;
  readonly source?: string;
}

async function seed(store: EngineStore, item: Seed): Promise<string> {
  const tier = item.tier ?? null;
  const revision = item.revision ?? 1;
  const readingId = fakeHash(`reading:${item.key}`);
  const entry = entryRow({
    key: item.key,
    source: item.source ?? "alpha",
    status: "listed",
    outcome: tier === null ? "timeline" : "notify",
    tier,
    revision,
    readRevision: revision,
    readingId,
    listedAt: item.listedAt === undefined ? TEST_EPOCH : item.listedAt,
    publishedAt: item.publishedAt ?? null,
  });
  await store.insertEntry(entry);
  await store.putReading(
    readingRow({
      id: readingId,
      entryId: entry.id,
      revision,
      createdAt: TEST_EPOCH + revision * HOUR,
      ...(item.document === null
        ? { document: null, nothingReason: "nothing" }
        : { document: item.document ?? documentRow({ headline: `Headline ${item.key}` }) }),
    }),
  );
  return entry.id;
}

function site(overrides: Partial<SiteOptions> = {}) {
  return createSite({
    store: memoryStore(),
    locale: pack("en"),
    siteOrigin: ORIGIN,
    clock: manualClock(TEST_EPOCH + 30 * 24 * HOUR),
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

test("an empty timeline says so", async () => {
  const { response, body } = await get(site(), "/");
  assert.equal(response.status, 200);
  assert.match(body, /<p class="empty">Nothing has been published yet\.<\/p>/u);
});

const fullDocument = documentRow({
  headline: "Tool 2.0 ships",
  summary: "A short summary of why it matters.",
  blocks: [
    { kind: "points", title: "What changed", items: [{ text: "Faster", note: "Twice as fast" }] },
    {
      kind: "discussion",
      summary: "Readers are split.",
      stances: [{ label: "For", text: "Good.", quote: "Ship it" }],
    },
    { kind: "quote", text: "We rebuilt it.", source: "The changelog" },
  ],
  links: {
    source: "https://example.com/releases/2.0",
    discussion: "https://forum.example.net/t/1",
  },
  attribution: "A submitter",
});

test("the entry page renders the document, its links, times, tier and meta tags", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    key: "full",
    tier: 2,
    revision: 2,
    publishedAt: TEST_EPOCH,
    document: fullDocument,
  });
  const { response, body } = await get(site({ store }), `/e/${id}`);
  assert.equal(response.status, 200);
  assert.match(body, /<html lang="en">/u);
  assert.match(body, /<title>Tool 2\.0 ships · AI News Tracker<\/title>/u);
  assert.match(body, /<meta name="description" content="A short summary of why it matters\." \/>/u);
  assert.match(body, new RegExp(`<link rel="canonical" href="${ORIGIN}/e/${id}" />`, "u"));
  assert.match(body, /<meta property="og:type" content="article" \/>/u);
  assert.match(body, /<meta property="og:title" content="Tool 2\.0 ships" \/>/u);
  assert.match(
    body,
    /<meta property="og:description" content="A short summary of why it matters\." \/>/u,
  );
  assert.match(body, new RegExp(`<meta property="og:url" content="${ORIGIN}/e/${id}" />`, "u"));
  assert.match(body, /<meta property="og:locale" content="en_US" \/>/u);
  assert.match(body, /<meta property="og:site_name" content="AI News Tracker" \/>/u);
  assert.match(
    body,
    /<meta property="article:published_time" content="2026-01-01T00:00:00.000Z" \/>/u,
  );
  assert.match(
    body,
    /<meta property="article:modified_time" content="2026-01-01T02:00:00.000Z" \/>/u,
  );
  const flat = body.replaceAll(/\s+/gu, " ");
  assert.match(flat, /<h1 class="entry-title">Tool 2\.0 ships<\/h1>/u);
  assert.match(
    flat,
    /<p class="edge-label on-gold"> <span class="tier tier-2" ><span class="signal signal-2"[^]*?<span class="tier-label" >Important<\/span/u,
  );
  assert.match(
    flat,
    /<p class="entry-time">Published <time datetime="2026-01-01T00:00:00.000Z">Jan 1, 00:00<\/time><\/p>/u,
  );
  assert.match(flat, /<p class="entry-attribution">A submitter<\/p>/u);
  assert.match(
    flat,
    /<h2 id="summary-title">In short<\/h2> <p class="entry-summary">A short summary of why it matters\.<\/p>/u,
  );
  assert.match(flat, /<h2>What changed<\/h2>/u);
  assert.match(flat, /<h2>What the community thinks<\/h2>/u);
  assert.match(flat, /<h2>Quote<\/h2>/u);
  assert.match(flat, /<figcaption>The changelog<\/figcaption>/u);
  assert.match(
    flat,
    /<p class="read-actions rail-actions"> <a class="read read-original-strong" href="https:\/\/example\.com\/releases\/2\.0" rel="noopener noreferrer">Read the source<\/a>/u,
  );
  assert.match(
    flat,
    /<a class="read read-discussion" href="https:\/\/forum\.example\.net\/t\/1" rel="noopener noreferrer">Open the discussion<\/a> <\/p> <details class="why" open> <summary><h2 id="why-title">Why this was selected<\/h2><\/summary>/u,
  );
  assert.equal(body.match(/<a [^>]*href="https?:/gu)?.length, 2);
});

test("a first revision without tier or attribution shows neither", async () => {
  const store = memoryStore();
  const id = await seed(store, { key: "plain", publishedAt: null });
  const { body } = await get(site({ store }), `/e/${id}`);
  assert.match(body, /<p class="entry-time">Published <time/u);
  assert.doesNotMatch(body, /entry-attribution|article:modified_time|class="tier-label/u);
  assert.match(body, /Read the source/u);
});

test("hostile document text is escaped on the timeline and the entry page", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    key: "hostile",
    document: documentRow({
      headline: HOSTILE,
      summary: HOSTILE,
      attribution: HOSTILE,
      blocks: [
        {
          kind: "points",
          title: HOSTILE,
          items: [{ text: HOSTILE, label: HOSTILE, note: HOSTILE }],
        },
        {
          kind: "discussion",
          summary: HOSTILE,
          stances: [{ label: HOSTILE, text: HOSTILE, quote: HOSTILE }],
        },
        { kind: "quote", text: HOSTILE, source: HOSTILE },
      ],
    }),
  });
  const handler = site({ store });
  for (const path of ["/", `/e/${id}`]) {
    const { body } = await get(handler, path);
    assert.doesNotMatch(
      body,
      /<script(?! src="\/assets\/site\.)|<img src=x|onerror=alert\(2\)>/u,
      path,
    );
    assert.match(body, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/u, path);
  }
});

test("the entry page sets code spans as code and keeps backticks out of the title and the description", async () => {
  const store = memoryStore();
  const id = await seed(store, {
    key: "code",
    document: documentRow({
      headline: "TinyGo `0.45.0` ships",
      summary: "Adds `reflect` and `</code><b>`. A stray ` stays.",
      blocks: [
        {
          kind: "points",
          items: [{ text: "Run `orca calendar update --where 空值`", note: "Needs `x & y`" }],
        },
        { kind: "quote", text: "Press `Tab` to complete" },
      ],
    }),
  });
  const { body } = await get(site({ store }), `/e/${id}`);
  assert.match(body, /<h1 class="entry-title">TinyGo <code>0\.45\.0<\/code> ships<\/h1>/u);
  assert.match(
    body,
    /<p class="entry-summary">Adds <code>reflect<\/code> and <code>&lt;\/code&gt;&lt;b&gt;<\/code>\. A stray ` stays\.<\/p>/u,
  );
  assert.match(
    body,
    /<p class="point-text">Run <code>orca calendar update --where 空值<\/code><\/p>/u,
  );
  assert.match(body, /<p class="point-note">Needs <code>x &amp; y<\/code><\/p>/u);
  assert.match(body, /<blockquote><p>Press <code>Tab<\/code> to complete<\/p>/u);
  assert.match(body, /<title>TinyGo 0\.45\.0 ships · /u);
  assert.match(body, /<meta property="og:title" content="TinyGo 0\.45\.0 ships"/u);
  assert.match(
    body,
    /<meta name="description" content="Adds reflect and &lt;\/code&gt;&lt;b&gt;\. A stray ` stays\."/u,
  );
  assert.doesNotMatch(body, /<b>/u);
});

function withReading(base: EngineStore, links: Document["links"], url?: string): EngineStore {
  return {
    ...base,
    async getEntry(id) {
      const entry = await base.getEntry(id);
      return entry === null || url === undefined ? entry : { ...entry, url };
    },
    async getReading(id) {
      const reading = await base.getReading(id);
      if (reading === null || reading.document === null) return reading;
      return { ...reading, document: { ...reading.document, links } };
    },
  };
}

test("links that are not http or https are never rendered", async () => {
  const base = memoryStore();
  const id = await seed(base, { key: "links" });
  const hostile = {
    source: "javascript:alert(1)",
    discussion: "data:text/html,<script>alert(1)</script>",
  };
  const fallback = await get(site({ store: withReading(base, hostile) }), `/e/${id}`);
  assert.doesNotMatch(fallback.body, /javascript:|data:text/u);
  assert.match(fallback.body, /href="https:\/\/example\.com\/links" rel="noopener noreferrer"/u);
  assert.doesNotMatch(fallback.body, /Open the discussion/u);

  const none = await get(
    site({ store: withReading(base, hostile, "vbscript:msgbox(1)") }),
    `/e/${id}`,
  );
  assert.equal(none.response.status, 200);
  assert.doesNotMatch(none.body, /javascript:|data:text|vbscript:|class="sources"/u);
});

test("unknown paths, unknown entries and unlisted entries are 404 pages", async () => {
  const store = memoryStore();
  const unlisted = await seed(store, { key: "unlisted", listedAt: null });
  const empty = await seed(store, { key: "empty", document: null });
  const handler = site({ store });
  for (const path of [
    "/nope",
    "/e/",
    "/e/not-a-hash",
    `/e/${fakeHash("missing")}`,
    `/e/${unlisted}`,
    `/e/${empty}`,
    `/e/${empty}/`,
    "/status/",
    "/assets/site.css",
    "/assets/site.0000.css",
    "/assets/other.0000000000000000.css",
    "/?cursor=",
    `/?cursor=${encodeURIComponent(HOSTILE)}`,
    `/?cursor=${"9".repeat(600)}`,
  ]) {
    const { response, body } = await get(handler, path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("cache-control"), "public, max-age=60", path);
    assertSecure(response);
    assert.match(body, /<h1>This item couldn’t be found\.<\/h1>/u, path);
    assert.match(body, /<meta name="robots" content="noindex" \/>/u, path);
    assert.doesNotMatch(body, /<script(?! src="\/assets\/site\.)|rel="canonical"/u, path);
  }
});

const SECRET = "db at 10.0.0.7 refused token sk-live-123";

async function fail(): Promise<never> {
  throw new AppError("upstream_unavailable", SECRET);
}

function failingStore(): EngineStore {
  return {
    ...memoryStore(),
    listTimeline: fail,
    getEntry: fail,
    listOpenIncidents: async () => {
      throw new Error(SECRET);
    },
  };
}

test("a failing store gives a 5xx page that reveals nothing internal", async () => {
  const logger = recordingLogger();
  const handler = site({ store: failingStore(), logger });
  for (const path of ["/", `/e/${fakeHash("x")}`, "/status", "/?cursor=abc"]) {
    const { response, body } = await get(handler, path);
    assert.equal(response.status, 500, path);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assertSecure(response);
    assert.match(body, /<h1>This page is temporarily unavailable\. Try again later\.<\/h1>/u);
    assert.doesNotMatch(body, /10\.0\.0\.7|sk-live|upstream_unavailable|AppError|Error:|at /u);
  }
  assert.deepEqual(
    logger.records.map((record) => [record.level, record.event, record.fields["code"]]),
    [
      ["error", "site.request_failed", "upstream_unavailable"],
      ["error", "site.request_failed", "upstream_unavailable"],
      ["error", "site.request_failed", "unexpected"],
      ["error", "site.request_failed", "upstream_unavailable"],
    ],
  );
});

test("the status page says all is healthy when nothing is open", async () => {
  const { response, body } = await get(site(), "/status");
  assert.equal(response.status, 200);
  assert.match(body, /<p class="status-ok">All sources are healthy<\/p>/u);
  assert.doesNotMatch(body, /href="\/status"/u);
});

test("the status page lists incidents by subject and stage with their code only", async () => {
  const store = memoryStore();
  const failure = { code: "timeout", message: `${SECRET} ${HOSTILE}` };
  await store.recordFailure(
    { subject: "beta", stage: "read" },
    { at: TEST_EPOCH + HOUR, ...failure },
  );
  await store.recordFailure(
    { subject: "beta", stage: "poll" },
    { at: TEST_EPOCH + 2 * HOUR, ...failure },
  );
  await store.recordFailure(
    { subject: "alerts", stage: "deliver" },
    { at: TEST_EPOCH, code: "rate_limited", message: SECRET },
  );
  const { body } = await get(site({ store, timeZone: "Asia/Tokyo" }), "/status");
  assert.doesNotMatch(body, /10\.0\.0\.7|sk-live|<script(?! src="\/assets\/site\.)|status-ok/u);
  const subjects = [...body.matchAll(/<li class="incident-source">\s*<h2>([^<]+)<\/h2>/gu)].map(
    (m) => m[1],
  );
  assert.deepEqual(subjects, ["alerts", "beta"]);
  const stages = [...body.matchAll(/<span class="incident-stage">([^<]+)<\/span>/gu)].map(
    (m) => m[1],
  );
  assert.deepEqual(stages, ["Delivery", "Poll", "Analysis"]);
  assert.match(
    body,
    /<span class="incident-since">Failing since <time datetime="2026-01-01T00:00:00.000Z">Jan 1, 2026, 9:00 AM<\/time><\/span>/u,
  );
  assert.match(body, /Error code <code>rate_limited<\/code>/u);
  assert.equal(body.match(/<code>timeout<\/code>/gu)?.length, 2);
});

const LOCALES: readonly LocaleId[] = ["zh-CN", "ja", "en"];
const OG_LOCALE: Record<LocaleId, string> = { "zh-CN": "zh_CN", ja: "ja_JP", en: "en_US" };

test("every page renders in each locale with its copy and language", async () => {
  for (const locale of LOCALES) {
    const copy = pack(locale);
    const store = memoryStore();
    const id = await seed(store, { key: "l", tier: 1, document: fullDocument });
    await store.recordFailure(
      { subject: "alpha", stage: "poll" },
      { at: TEST_EPOCH, code: "timeout", message: "m" },
    );
    const handler = site({ store, locale: copy });
    const timeline = await get(handler, "/");
    const entry = await get(handler, `/e/${id}`);
    const status = await get(handler, "/status");
    const missing = await get(handler, "/missing");
    for (const { body } of [timeline, entry, status, missing]) {
      assert.match(body, new RegExp(`<html lang="${locale}">`, "u"), locale);
      assert.ok(body.includes(`>${copy.label("site.skipLink")}</a>`), locale);
      assert.ok(body.includes(`aria-label="${copy.label("site.nav.label")}"`), locale);
    }
    assert.ok(
      timeline.body.includes(`<h1 class="visually-hidden">${copy.label("site.nav.timeline")}</h1>`),
      locale,
    );
    assert.ok(timeline.body.includes(copy.label("site.tier.1")), locale);
    assert.ok(entry.body.includes(copy.label("site.entry.why")), locale);
    assert.ok(entry.body.includes(copy.label("site.entry.summary")), locale);
    assert.ok(entry.body.includes(copy.label("site.entry.discussion")), locale);
    assert.ok(entry.body.includes(copy.label("site.entry.readOriginal")), locale);
    assert.ok(entry.body.includes(`<meta property="og:locale" content="${OG_LOCALE[locale]}" />`));
    assert.ok(status.body.includes(copy.label("site.status.stage.poll")), locale);
    assert.ok(status.body.includes(copy.label("site.status.errorCode")), locale);
    assert.ok(missing.body.includes(copy.label("site.error.notFound")), locale);
  }
});

test("the stylesheet is served under its content hash with long caching, and briefly under an old one", async () => {
  const handler = site();
  const { body } = await get(handler, "/");
  const href = /<link rel="stylesheet" href="([^"]+)" \/>/u.exec(body)?.[1];
  const served = `${fontFaces("en")}${stylesheet}`;
  const hash = (await sha256Hex(served)).slice(0, 16);
  assert.equal(href, `/assets/site.${hash}.css`);
  const css = await get(handler, href);
  assert.equal(css.response.status, 200);
  assert.equal(css.response.headers.get("content-type"), "text/css; charset=utf-8");
  assert.equal(css.response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assertSecure(css.response);
  assert.equal(css.body, served);

  const stale = await get(handler, "/assets/site.0000000000000000.css");
  assert.equal(stale.response.status, 200);
  assert.equal(stale.response.headers.get("cache-control"), "public, max-age=60");
  assertSecure(stale.response);
  assert.equal(stale.body, served);
});

test("the stylesheet names M PLUS 1p for Japanese pages only, and every page links the app icons", async () => {
  for (const locale of ["ja", "zh-CN", "en"] as const) {
    const handler = site({ locale: pack(locale) });
    const { body } = await get(handler, "/");
    assert.match(
      body,
      /<link rel="icon" type="image\/png" sizes="64x64" href="\/assets\/app\/icon-64.png" \/>/u,
    );
    assert.match(body, /<link rel="apple-touch-icon" href="\/assets\/app\/icon-180.png" \/>/u);
    const href = /<link rel="stylesheet" href="([^"]+)" \/>/u.exec(body)?.[1] ?? assert.fail();
    const css = (await get(handler, href)).body;
    assert.equal(css.includes('font-family:"M PLUS 1p"'), locale === "ja", locale);
    assert.ok(css.includes('font-family:"Outfit"'));
    assert.ok(
      !/fonts\.googleapis|https?:\/\//u.test(css.replaceAll("http://www.w3.org/2000/svg", "")),
    );
  }
});

test("every response carries the security headers and no page has inline script or style", async () => {
  const store = memoryStore();
  const id = await seed(store, { key: "s", document: fullDocument });
  const handler = site({ store });
  for (const path of ["/", `/e/${id}`, "/status", "/missing"]) {
    const { response, body } = await get(handler, path);
    assertSecure(response);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.doesNotMatch(
      body,
      /<script(?! src="\/assets\/site\.)|<style|style="|\son[a-z]+=/u,
      path,
    );
  }
  assert.match(CONTENT_SECURITY_POLICY, /default-src 'none'/u);
  assert.match(CONTENT_SECURITY_POLICY, /script-src 'self'; style-src 'self'/u);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /unsafe-|data:|https?:/u);
  assert.match(CONTENT_SECURITY_POLICY, /frame-ancestors 'none'/u);
  assert.match(CONTENT_SECURITY_POLICY, /(?:^|; )connect-src 'self'(?:;|$)/u);
});

test("the one script is served under its content hash, and every page loads it from the head", async () => {
  const handler = site();
  const { body } = await get(handler, "/");
  const src = /<script src="([^"]+)"><\/script>/u.exec(body)?.[1] ?? assert.fail("no script");
  assert.equal(src, `/assets/site.${(await sha256Hex(script)).slice(0, 16)}.js`);
  const served = await get(handler, src);
  assert.equal(served.response.status, 200);
  assert.equal(served.response.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(served.response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assertSecure(served.response);
  assert.equal(served.body, script);
  const stale = await get(handler, "/assets/site.0000000000000000.js");
  assert.equal(stale.response.headers.get("cache-control"), "public, max-age=60");
  assert.equal((await get(handler, "/assets/site.js")).response.status, 404);
  assert.match(script, /prefers-reduced-motion: reduce/u);
});

test("HEAD answers without a body and other methods are refused", async () => {
  const handler = site();
  const head = await get(handler, "/", "HEAD");
  assert.equal(head.response.status, 200);
  assert.equal(head.body, "");
  assertSecure(head.response);
  const post = await get(handler, "/", "POST");
  assert.equal(post.response.status, 405);
  assert.equal(post.response.headers.get("allow"), "GET, HEAD");
  assertSecure(post.response);
});

test("canonical and Open Graph URLs follow the configured origin", async () => {
  const store = memoryStore();
  const id = await seed(store, { key: "c" });
  const handler = site({ store, siteOrigin: "https://reader.example.com/" });
  const { body } = await get(handler, `/e/${id}`);
  assert.match(body, new RegExp(`rel="canonical" href="https://reader.example.com/e/${id}"`, "u"));
  const home = await get(handler, "/");
  assert.match(home.body, /rel="canonical" href="https:\/\/reader\.example\.com\/"/u);
});

// Every same-site address a page writes: links, form actions, scripts and images.
function localAddresses(body: string): string[] {
  return [...body.matchAll(/\b(?:href|src|action)="(\/[^"]*)"/gu)].map((match) => match[1] ?? "");
}

// Files the deployment serves itself keep the paths it gives them, wherever the site is mounted.
const DEPLOYMENT_FILES = /^\/assets\/(?:app|fonts|icons)\//u;

test("a site mounted under a path answers only below it and writes every link under it", async () => {
  const store = memoryStore();
  const ids: string[] = [];
  for (let index = 0; index < 32; index += 1) {
    ids.push(await seed(store, { key: `p${index}`, listedAt: TEST_EPOCH + index * HOUR }));
  }
  const mounted = "https://example.org/news";
  const handler = site({ store, siteOrigin: `${mounted}/` });
  const at = async (path: string, method = "GET") => {
    const response = await handler(new Request(`https://example.org${path}`, { method }));
    return { response, body: await response.text() };
  };

  const home = await at("/news/");
  assert.equal(home.response.status, 200);
  assert.match(home.body, /<a class="brand" href="\/news\/"/u);
  assert.match(home.body, /rel="canonical" href="https:\/\/example\.org\/news\/"/u);
  assert.match(home.body, /og:url" content="https:\/\/example\.org\/news\/"/u);
  assert.match(home.body, new RegExp(`href="/news/e/${ids[31]}"`, "u"));
  assert.match(home.body, /href="\/news\/\?cursor=[^"]+"\s+rel="next"/u);
  const stylesheetPath =
    /<link rel="stylesheet" href="(\/news\/assets\/site\.[0-9a-f]{16}\.css)"/u.exec(home.body)?.[1];
  const scriptPath = /<script src="(\/news\/assets\/site\.[0-9a-f]{16}\.js)"/u.exec(home.body)?.[1];
  assert.ok(stylesheetPath !== undefined && scriptPath !== undefined);
  const css = await at(stylesheetPath);
  assert.equal(css.response.status, 200);
  assert.match(css.body, /url\(\/assets\/fonts\//u);
  assert.equal((await at(scriptPath)).response.status, 200);

  const next = /href="(\/news\/\?cursor=[^"]+)"\s+rel="next"/u.exec(home.body)?.[1] ?? "";
  const pages = [
    home,
    await at(next.replaceAll("&amp;", "&")),
    await at(`/news/e/${ids[0]}`),
    await at("/news/status"),
    await at("/news/nope"),
  ];
  assert.deepEqual(
    pages.map((one) => one.response.status),
    [200, 200, 200, 200, 404],
  );
  const entry = pages[2]?.body ?? "";
  assert.match(entry, new RegExp(`rel="canonical" href="${mounted}/e/${ids[0]}"`, "u"));
  assert.match(entry, new RegExp(`og:url" content="${mounted}/e/${ids[0]}"`, "u"));
  assert.match(pages[4]?.body ?? "", /class="pill pill-outline" href="\/news\/"/u);
  for (const { body } of pages) {
    const addresses = localAddresses(body);
    assert.ok(addresses.length > 0);
    for (const address of addresses) {
      assert.ok(
        address.startsWith("/news/") || DEPLOYMENT_FILES.test(address),
        `${address} is outside the base`,
      );
    }
  }

  const bareBase = await at("/news");
  assert.equal(bareBase.response.status, 308);
  assert.equal(bareBase.response.headers.get("location"), "/news/");
  assertSecure(bareBase.response);
  const withQuery = await handler(new Request("https://example.org/news?source=alpha"));
  assert.equal(withQuery.headers.get("location"), "/news/?source=alpha");
  for (const outside of ["/", "/status", `/e/${ids[0]}`, "/newsroom/", stylesheetPath.slice(5)]) {
    const { response } = await at(outside);
    assert.equal(response.status, 404, outside);
    assertSecure(response);
  }
  assert.equal((await at("/news/", "HEAD")).response.status, 200);
});

test("the same site at the root writes its links at the root", async () => {
  const store = memoryStore();
  const id = await seed(store, { key: "root" });
  const handler = site({ store });
  for (const path of ["/", `/e/${id}`, "/status", "/nope"]) {
    const { body } = await get(handler, path);
    for (const address of localAddresses(body)) {
      assert.ok(!address.startsWith("/news"), address);
      assert.ok(address.startsWith("/"), address);
    }
  }
  const { body } = await get(handler, "/");
  assert.match(body, /<a class="brand" href="\/"/u);
  assert.match(body, new RegExp(`href="/e/${id}"`, "u"));
  assert.match(body, /<link rel="stylesheet" href="\/assets\/site\.[0-9a-f]{16}\.css"/u);
});

test("the site uses the pack it is given and reads the language from its id", async () => {
  const labels: string[] = [];
  const en = pack("en");
  const locale = {
    ...en,
    id: "ja" as const,
    label(key: string, vars?: Readonly<Record<string, string | number>>): string {
      labels.push(key);
      return key === "site.nav.timeline" ? "Custom timeline" : en.label(key as "site.name", vars);
    },
  };
  const { body } = await get(site({ locale }), "/");
  assert.match(body, /<html lang="ja">/u);
  assert.match(body, /<h1 class="visually-hidden">Custom timeline<\/h1>/u);
  assert.ok(labels.includes("site.skipLink"));
});

test("an invalid origin or time zone is a configuration error", () => {
  for (const options of [
    { siteOrigin: "javascript:alert(1)" },
    { siteOrigin: "nope" },
    { timeZone: "Mars/Base" },
  ]) {
    assert.throws(
      () => site(options),
      (error) => error instanceof AppError && error.code === "invalid_config",
    );
  }
});
