import assert from "node:assert/strict";
import { test } from "node:test";

import { renderToString } from "./html.ts";
import { displayHost, safeHref } from "./link.ts";
import { documentShell } from "./shell.ts";
import type { ShellProps } from "./shell.ts";
import { tierMark } from "./tier.ts";
import { timeDisplay } from "./time.ts";
import { html } from "./html.ts";

const HOSTILE = `"><script>alert(1)</script>`;

test("safeHref keeps http and https and refuses everything else", () => {
  assert.equal(safeHref("https://example.com/a b"), "https://example.com/a%20b");
  assert.equal(safeHref("http://example.com"), "http://example.com/");
  for (const value of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    " javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "//example.com/x",
    "/relative",
    "https://user:secret@example.com/",
    "not a url",
    "",
    null,
    undefined,
  ]) {
    assert.equal(safeHref(value), null, String(value));
  }
});

test("displayHost drops the scheme and www", () => {
  assert.equal(displayHost("https://www.example.com/a/b"), "example.com");
});

test("tier marks and times render their text", async () => {
  const mark = await renderToString(tierMark({ tier: 1, label: "Notable" }));
  assert.match(mark, /^<span class="tier tier-1"\s*>/u);
  assert.match(
    mark,
    /<span class="signal signal-1" aria-hidden="true"\s*><i><\/i><i><\/i><i><\/i\s*><\/span>/u,
  );
  assert.match(mark, /<span class="tier-label">Notable<\/span>/u);
  const none = await renderToString(tierMark(null));
  assert.match(none, /class="signal signal-0"/u);
  assert.doesNotMatch(none, /tier-label/u);
  assert.equal(
    await renderToString(timeDisplay({ iso: "2026-01-01T00:00:00.000Z", text: "Jan 1" })),
    `<time datetime="2026-01-01T00:00:00.000Z">Jan 1</time>`,
  );
});

function shell(overrides: Partial<ShellProps> = {}): ShellProps {
  return {
    lang: "en",
    title: "Title",
    description: "Description",
    canonical: "https://news.example.org/",
    openGraph: null,
    noindex: false,
    stylesheet: "/assets/site.abc.css",
    script: "/assets/site.def.js",
    siteName: "Tracker",
    skipLink: "Skip to content",
    nav: {
      label: "Main",
      items: [
        { href: "/", label: "Timeline", current: true },
        { href: "/status", label: "Status", current: false },
      ],
    },
    main: html`<h1>Hello</h1>`,
    home: "/",
    ...overrides,
  };
}

test("the shell sets language, landmarks, skip link, stylesheet and current page", async () => {
  const out = await renderToString(documentShell(shell()));
  assert.ok(out.startsWith("<!doctype html>"));
  assert.match(out, /<html lang="en">/u);
  assert.match(out, /<a class="skip-link" href="#main">Skip to content<\/a>/u);
  assert.match(out, /<header class="site-header">/u);
  assert.match(out, /<nav class="site-nav" aria-label="Main">/u);
  assert.match(out, /<main id="main"[^>]*><h1>Hello<\/h1><\/main>/u);
  assert.doesNotMatch(out, /<footer/u);
  assert.match(out, /<img\s+class="brand-mark"\s+src="\/assets\/app\/icon-180.png"\s+alt=""/u);
  assert.match(out, /<link rel="stylesheet" href="\/assets\/site\.abc\.css" \/>/u);
  assert.match(out, /<script src="\/assets\/site\.def\.js"><\/script>/u);
  assert.match(out, /<link rel="canonical" href="https:\/\/news\.example\.org\/" \/>/u);
  assert.match(out, /<a href="\/" aria-current="page"\s*>Timeline<\/a/u);
  assert.match(out, /<a href="\/status"\s*>Status<\/a/u);
  assert.match(out, /<a class="brand" href="\/"/u);
  const mounted = await renderToString(documentShell(shell({ home: "/news/" })));
  assert.match(mounted, /<a class="brand" href="\/news\/"/u);
  assert.doesNotMatch(out, /<script(?! src="\/assets\/site\.)|style="|robots|og:/u);
});

test("a page can hold its first paint until the end of its main", async () => {
  const out = await renderToString(documentShell(shell({ renderAfter: "stream-end" })));
  const head = out.slice(0, out.indexOf("</head>"));
  assert.match(head, /<link rel="expect" href="#stream-end" blocking="render" \/>/u);
  assert.equal(head.match(/rel="expect"/gu)?.length, 1);
});

test("the first paint waits for the main, so a transition finds the title it shares", async () => {
  const out = await renderToString(documentShell(shell()));
  const head = out.slice(0, out.indexOf("</head>"));
  assert.match(head, /<link rel="expect" href="#main" blocking="render" \/>/u);
  assert.ok(
    head.indexOf('rel="expect"') < head.indexOf("<script"),
    "declared before the script runs",
  );
  assert.match(out, /<main id="main"/u);
  assert.equal(out.match(/id="main"/gu)?.length, 1);
});

test("the shell writes escaped Open Graph tags and noindex when asked", async () => {
  const out = await renderToString(
    documentShell(
      shell({
        title: HOSTILE,
        description: HOSTILE,
        canonical: null,
        noindex: true,
        openGraph: {
          type: "article",
          title: HOSTILE,
          description: "Desc",
          url: "https://news.example.org/e/1",
          siteName: "Tracker",
          locale: "en_US",
          publishedTime: "2026-01-01T00:00:00.000Z",
        },
      }),
    ),
  );
  assert.doesNotMatch(
    out,
    /<script(?! src="\/assets\/site\.)|rel="canonical"|article:modified_time/u,
  );
  assert.match(out, /<title>&quot;&gt;&lt;script&gt;/u);
  assert.match(out, /<meta property="og:title" content="&quot;&gt;&lt;script&gt;/u);
  assert.match(out, /<meta property="og:url" content="https:\/\/news\.example\.org\/e\/1" \/>/u);
  assert.match(
    out,
    /<meta property="article:published_time" content="2026-01-01T00:00:00.000Z" \/>/u,
  );
  assert.match(out, /<meta name="robots" content="noindex" \/>/u);
});
