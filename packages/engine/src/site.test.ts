import assert from "node:assert/strict";
import { test } from "node:test";

import { entryPath, entryUrl } from "./site.ts";
import { fakeHash } from "./testing/rows.ts";

test("entryUrl is the entry's page under the site's origin", () => {
  const id = fakeHash("entry");
  for (const origin of [
    "https://news.example.com",
    "https://news.example.com/",
    "https://news.example.com/ignored/path?q=1#top",
  ]) {
    assert.equal(entryUrl(origin, id), `https://news.example.com/e/${id}`);
  }
  assert.equal(entryUrl("http://localhost:8787", id), `http://localhost:8787/e/${id}`);
  assert.equal(entryPath(id), `/e/${id}`);
});

test("entryUrl refuses an origin that is not http or https", () => {
  for (const origin of ["news.example.com", "javascript:alert(1)", "ftp://example.com"]) {
    assert.throws(() => entryUrl(origin, "x"), { code: "invalid_config" });
  }
});
