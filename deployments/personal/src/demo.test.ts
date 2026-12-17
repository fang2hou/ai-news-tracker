import assert from "node:assert/strict";
import { test } from "node:test";

import { demoRun } from "./demo.ts";

async function page(site: (request: Request) => Promise<Response>, path: string) {
  const response = await site(new Request(new URL(path, "https://news.example.org")));
  return { status: response.status, html: (await response.text()).replaceAll(/\s+/gu, " ") };
}

test("the local run's demo shows a hero, the panel and every kind of row, in every locale", async () => {
  for (const locale of ["ja", "zh-CN", "en"] as const) {
    const { site } = await demoRun(locale);
    const timeline = await page(site, "/");
    assert.equal(timeline.status, 200, locale);
    assert.match(timeline.html, /<article class="hero on-gold">/u, locale);
    assert.match(timeline.html, /<aside class="board"/u, locale);
    const rows = timeline.html.split('<li class="row">').slice(1);
    assert.ok(
      rows.some((row) => row.includes("row-pulse")),
      locale,
    );
    assert.ok(
      rows.some((row) => row.includes("row-figure")),
      locale,
    );
    assert.ok(
      rows.some((row) => !row.includes("row-metric")),
      locale,
    );
    assert.match(timeline.html, /rel="next"/u, locale);
    const entry = /href="(\/e\/[0-9a-f]{64})"/u.exec(timeline.html)?.[1] ?? assert.fail("no entry");
    const archive = await page(site, "/d/daily");
    assert.match(archive.html, /href="\/d\/daily\/2026-12-01"/u, locale);
    const brief = await page(site, "/d/daily/2026-12-01");
    assert.equal(brief.html.match(/class="issue-ref"/gu)?.length, 5, locale);
    for (const path of [
      entry,
      "/s/hn/trend",
      "/status",
      "/?source=hn",
      "/?source=changelog",
      "/d/daily",
      "/d/daily/2026-12-01",
    ]) {
      const found = await page(site, path);
      assert.equal(found.status, 200, `${locale} ${path}`);
      assert.doesNotMatch(
        found.html,
        /<script(?! src="\/assets\/site\.)|style="|熱度|熱量/u,
        `${locale} ${path}`,
      );
    }
  }
});
