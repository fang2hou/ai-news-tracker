import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { classifyHtml } from "./html-page.ts";

const fixture = (name: string): string =>
  readFileSync(new URL(`../fixtures/pages/${name}`, import.meta.url), "utf8");

const ARTICLE_TEXT =
  "Version 2.4 adds a review mode that runs the whole test suite before it proposes a diff. ".repeat(
    4,
  );

test("a Cloudflare managed challenge is a wall, whatever status it came with", () => {
  assert.deepEqual(classifyHtml(fixture("cloudflare-challenge.html.txt")), {
    kind: "gated",
    wall: "challenge",
  });
});

test("a DataDome interstitial with an ordinary title is a wall", () => {
  assert.deepEqual(classifyHtml(fixture("datadome-interstitial.html.txt")), {
    kind: "gated",
    wall: "challenge",
  });
});

test("a page that only shows a verification widget is a CAPTCHA wall", () => {
  const html = `<html><head><title>example.com</title></head><body><form action="/verify" method="post">
    <div class="h-captcha" data-sitekey="key"></div><button>Continue</button></form></body></html>`;
  assert.deepEqual(classifyHtml(html), { kind: "gated", wall: "captcha" });
  const titled = `<html><head><title>Verify you are human</title></head><body><main><p>${ARTICLE_TEXT}</p>
    <div class="cf-turnstile" data-sitekey="key"></div></main></body></html>`;
  assert.deepEqual(classifyHtml(titled), { kind: "gated", wall: "captcha" });
});

test("a blocking title over little text is a wall even without a vendor's marks", () => {
  for (const title of ["Access Denied", "Attention Required! | Cloudflare", "Just a moment..."]) {
    const html = `<html><head><title>${title}</title></head><body><p>You don't have permission to access this server. Reference #18.0000</p></body></html>`;
    assert.deepEqual(classifyHtml(html), { kind: "gated", wall: "challenge" }, title);
  }
});

test("a sign-in form or a paywall in front of the piece is a wall", () => {
  const login = `<html><head><title>Sign in · Example</title></head><body><form action="/session" method="post">
    <input name="login" type="text"><input name="password" type="password"><button>Sign in</button></form></body></html>`;
  assert.deepEqual(classifyHtml(login), { kind: "gated", wall: "login" });
  const paywall = `<html><head><title>Agents at work</title><script type="application/ld+json">
    {"@type":"NewsArticle","isAccessibleForFree":false}</script></head><body><article><p>The first paragraph only.</p></article>
    <div class="paywall">Subscribe to keep reading.</div></body></html>`;
  assert.deepEqual(classifyHtml(paywall), { kind: "gated", wall: "paywall" });
});

test("an article about CAPTCHAs that embeds one in its comment form is prose", () => {
  const result = classifyHtml(fixture("captcha-article.html.txt"));
  assert.equal(result.kind, "prose");
  if (result.kind !== "prose") return;
  assert.equal(result.from, "document");
  assert.match(result.page.text, /^How bot walls broke our crawler\n\nOur documentation crawler/u);
});

test("a short genuine article is kept, with or without a generic noscript warning", () => {
  const html = `<html><head><title>2.4.1</title><script src="/app.js"></script></head><body>
    <noscript>Please enable JavaScript for the best experience.</noscript>
    <article><p>2.4.1 fixes a crash on start-up.</p></article></body></html>`;
  assert.deepEqual(classifyHtml(html), {
    kind: "prose",
    page: { title: "2.4.1", text: "2.4.1 fixes a crash on start-up." },
    from: "document",
  });
  const mounted = `<html><head><script type="module" src="/app.js"></script></head><body><div id="root"></div>
    <main><p>Security advisory: rotate your tokens.</p></main></body></html>`;
  assert.equal(classifyHtml(mounted).kind, "prose");
});

test("an empty application root with a bootstrap script is a shell", () => {
  assert.deepEqual(classifyHtml(fixture("spa-shell.html.txt")), { kind: "shell" });
  const breadcrumb = `<html><head><script src="/_next/static/main.js"></script></head><body>
    <div class="crumbs">Home / Blog</div><div id="__next"></div></body></html>`;
  assert.deepEqual(classifyHtml(breadcrumb), { kind: "shell" });
  const placeholder = `<html><body><p>This site requires JavaScript to run.</p></body></html>`;
  assert.deepEqual(classifyHtml(placeholder), { kind: "shell" });
});

test("a shell's noscript article or main landmark is read in its place", () => {
  const result = classifyHtml(fixture("discourse-noscript.html.txt"));
  assert.equal(result.kind, "prose");
  if (result.kind !== "prose") return;
  assert.equal(result.from, "noscript");
  assert.equal(
    result.page.title,
    "Agent review mode shipped in 2.4 - Announcements - Example Forum",
  );
  assert.match(result.page.text, /^Agent review mode shipped in 2\.4\n/u);
  assert.match(result.page.text, /refuses to propose one while any test fails/u);
  assert.match(result.page.text, /scoped it to the changed packages/u);
  assert.doesNotMatch(result.page.text, /Categories|overflow-y|Example Forum$/u);

  const article = `<html><head><script src="/app.js"></script></head><body><div id="app"></div>
    <noscript><article><p>${ARTICLE_TEXT}</p></article></noscript></body></html>`;
  const read = classifyHtml(article);
  assert.equal(read.kind, "prose");
  assert.equal(read.kind === "prose" ? read.from : null, "noscript");
});

test("a noscript block without a landmark, or with too little in it, is never read", () => {
  const warning = `<html><head><script src="/app.js"></script></head><body><div id="app"></div>
    <noscript><div><p>${ARTICLE_TEXT}</p></div></noscript></body></html>`;
  assert.deepEqual(classifyHtml(warning), { kind: "shell" });
  const thin = `<html><head><script src="/app.js"></script></head><body><div id="app"></div>
    <noscript><article><p>Enable JavaScript to continue.</p></article></noscript></body></html>`;
  assert.deepEqual(classifyHtml(thin), { kind: "shell" });
});

test("a challenge never yields its noscript text", () => {
  const html = `<html><head><title>Just a moment...</title></head><body><div id="root"></div>
    <script src="/app.js"></script><noscript><article><p>${ARTICLE_TEXT}</p></article></noscript></body></html>`;
  assert.deepEqual(classifyHtml(html), { kind: "gated", wall: "challenge" });
});

test("a page with no text and no application marks is empty", () => {
  assert.deepEqual(classifyHtml("<html><body></body></html>"), { kind: "empty" });
});
