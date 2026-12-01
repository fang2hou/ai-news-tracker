import assert from "node:assert/strict";
import { test } from "node:test";

import { canonicalUrl } from "./text.ts";

test("a canonical address ignores tracking parameters, parameter order, host case, fragments and a trailing slash", () => {
  assert.equal(
    canonicalUrl("https://Vendor.Example/news/launch/?utm_source=hn&b=2&a=1#top"),
    "https://vendor.example/news/launch?a=1&b=2",
  );
  assert.equal(
    canonicalUrl("https://vendor.example/news/launch"),
    canonicalUrl("https://VENDOR.example/news/launch?utm_campaign=x"),
  );
  assert.notEqual(
    canonicalUrl("https://vendor.example/a"),
    canonicalUrl("https://vendor.example/b"),
  );
  assert.equal(canonicalUrl("ftp://vendor.example/a"), null);
  assert.equal(canonicalUrl("not a url"), null);
});
