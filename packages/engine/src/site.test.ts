import assert from "node:assert/strict";
import { test } from "node:test";

import { assetUrl, entryPath, entryUrl, siteAddress, sitePath, siteUrl } from "./site.ts";
import { fakeHash } from "./testing/rows.ts";

test("entryUrl is the entry's page at the root of the site's origin", () => {
  const id = fakeHash("entry");
  for (const origin of ["https://news.example.com", "https://news.example.com/"]) {
    assert.equal(entryUrl(origin, id), `https://news.example.com/e/${id}`);
  }
  assert.equal(entryUrl("http://localhost:8787", id), `http://localhost:8787/e/${id}`);
  assert.equal(entryPath(id), `/e/${id}`);
});

test("a path in siteOrigin is the base the site is mounted under", () => {
  const id = fakeHash("entry");
  for (const origin of ["https://example.org/news", "https://example.org/news/"]) {
    assert.deepEqual(siteAddress(origin), { origin: "https://example.org", base: "/news" });
    assert.equal(entryUrl(origin, id), `https://example.org/news/e/${id}`);
  }
  const deep = siteAddress("https://example.org:8443/apps/news-1/site");
  assert.deepEqual(deep, { origin: "https://example.org:8443", base: "/apps/news-1/site" });
  assert.equal(sitePath(deep, "/"), "/apps/news-1/site/");
  assert.equal(sitePath(deep, "/s/hn/trend"), "/apps/news-1/site/s/hn/trend");
  assert.equal(siteUrl(deep, "/status"), "https://example.org:8443/apps/news-1/site/status");
  const root = siteAddress("https://example.org");
  assert.equal(sitePath(root, "/"), "/");
  assert.equal(siteUrl(root, "/status"), "https://example.org/status");
  assert.throws(() => sitePath(root, "status"), { code: "internal" });
});

test("assetUrl keeps a deployment's own file at its root path, whatever the base", () => {
  const icon = "/assets/icons/hn.png";
  assert.equal(
    assetUrl("https://news.example.com", icon),
    "https://news.example.com/assets/icons/hn.png",
  );
  assert.equal(
    assetUrl("https://example.org/news/", icon),
    "https://example.org/assets/icons/hn.png",
  );
  assert.throws(() => assetUrl("https://example.org", "assets/icons/hn.png"), { code: "internal" });
});

test("siteOrigin refuses what is not an http or https origin and a plain path", () => {
  for (const origin of [
    "news.example.com",
    "javascript:alert(1)",
    "ftp://example.com",
    "https://example.org/news?q=1",
    "https://example.org/news#top",
    "https://user:pass@example.org/news",
    "https://example.org/a%20b",
    "https://example.org//news",
    "https://example.org/.hidden",
  ]) {
    assert.throws(() => siteAddress(origin), { code: "invalid_config" }, origin);
    assert.throws(() => entryUrl(origin, "x"), { code: "invalid_config" }, origin);
  }
});
