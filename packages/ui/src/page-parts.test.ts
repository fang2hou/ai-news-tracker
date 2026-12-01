import assert from "node:assert/strict";
import { test } from "node:test";

import { badge } from "./badge.ts";
import { html, renderToString } from "./html.ts";
import { link } from "./link.ts";
import { notice, pageHead } from "./notice.ts";
import { embedSafeHtml, toSafeHtml } from "./safe.ts";
import { pageStylesheet, stylesheet } from "./styles.ts";
import { dataTable } from "./table.ts";

const HOSTILE = `"><script>alert(1)</script>`;
const ESCAPED = "&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;";

test("toSafeHtml renders markup with every interpolated string escaped", async () => {
  const safe = await toSafeHtml(html`<p title="${HOSTILE}">${HOSTILE}</p>`);
  assert.equal(safe, `<p title="${ESCAPED}">${ESCAPED}</p>`);
  assert.equal(
    await renderToString(html`<main>${embedSafeHtml(safe)}</main>`),
    `<main>${safe}</main>`,
  );
});

const renderLink = async (href: string | null): Promise<string> =>
  renderToString(link(href, HOSTILE));

test("link follows http(s) addresses and site paths, and shows anything else as text", async () => {
  assert.equal(
    await renderLink("https://example.com/a b"),
    `<a href="https://example.com/a%20b" rel="noopener noreferrer">${ESCAPED}</a>`,
  );
  assert.equal(await renderLink("/e/abc"), `<a href="/e/abc">${ESCAPED}</a>`);
  for (const href of [
    "javascript:alert(1)",
    "//evil.example/x",
    "/\\evil.example",
    "e/abc",
    null,
  ]) {
    assert.equal(await renderLink(href), ESCAPED, String(href));
  }
});

test("badge, pageHead and notice escape their text", async () => {
  assert.equal(
    await renderToString(badge(HOSTILE, "alert")),
    `<span class="badge badge-alert">${ESCAPED}</span>`,
  );
  assert.equal(
    await renderToString(badge("Plain")),
    `<span class="badge badge-neutral">Plain</span>`,
  );
  const head = await renderToString(pageHead(HOSTILE, HOSTILE, html`<b>${HOSTILE}</b>`));
  assert.ok(head.includes(`<h1>${ESCAPED}</h1>`));
  assert.ok(head.includes(`<p class="lede">${ESCAPED}</p>`));
  assert.ok(head.includes(`<p class="page-meta"><b>${ESCAPED}</b></p>`));
  assert.ok(!(await renderToString(pageHead("Only"))).includes("lede"));
  assert.equal(await renderToString(notice(HOSTILE, "empty")), `<p class="empty">${ESCAPED}</p>`);
  assert.equal(
    await renderToString(notice(HOSTILE, "warning")),
    `<p class="notice" role="status">${ESCAPED}</p>`,
  );
});

test("dataTable labels every cell with its column for the stacked layout", async () => {
  const table = await renderToString(
    dataTable({
      caption: HOSTILE,
      columns: [
        { key: "rank", label: "Rank", numeric: true },
        { key: "title", label: HOSTILE, lead: true },
      ],
      rows: [
        { rank: "1", title: HOSTILE },
        { rank: "2", title: html`<em>${"Second"}</em>` },
      ],
    }),
  );
  assert.ok(!table.includes("<script>"));
  assert.ok(table.includes(`<th scope="col" class="num">Rank</th>`));
  assert.ok(table.includes(`<th scope="col" class="lead">${ESCAPED}</th>`));
  assert.ok(table.includes(`<td data-label="Rank" class="num">1</td>`));
  assert.ok(table.includes(`<td data-label="${ESCAPED}" class="lead">${ESCAPED}</td>`));
  assert.ok(table.includes(`<td data-label="${ESCAPED}" class="lead"><em>Second</em></td>`));
  assert.equal(table.match(/<tr>/gu)?.length, 3);
});

test("the page components' styles are separate from the site's stylesheet", () => {
  for (const name of [".data-table", ".badge", ".notice", ".page-meta", ".cell-list"]) {
    assert.ok(pageStylesheet.includes(name), name);
    assert.ok(!stylesheet.includes(name), name);
  }
  assert.match(pageStylesheet, /@media \(max-width: 47\.99rem\)/u);
});
