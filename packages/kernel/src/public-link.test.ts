import assert from "node:assert/strict";
import { test } from "node:test";

import { publicLink, urlsInText } from "./public-link.ts";

test("keeps an http(s) address with its query and drops the fragment", () => {
  assert.equal(
    publicLink(" https://code.claude.com/docs/en/changelog?x=1#v2 "),
    "https://code.claude.com/docs/en/changelog?x=1",
  );
  assert.equal(publicLink("http://example.com"), "http://example.com");
});

test("refuses other schemes, credentials, whitespace, control characters and long addresses", () => {
  for (const input of [
    "javascript:alert(1)",
    "ftp://example.com/file",
    "//example.com/path",
    "/relative/path",
    "https://user:secret@example.com/",
    "https://user@example.com/",
    "https://example.com/a b",
    "https://example.com/\u0000",
    "https://",
    `https://example.com/${"a".repeat(2048)}`,
  ]) {
    assert.equal(publicLink(input), null, input);
  }
});

test("finds addresses in prose and leaves the sentence's punctuation outside", () => {
  assert.deepEqual(
    urlsInText("See https://example.com/a. Or (https://en.wikipedia.org/wiki/Foo_(bar)), ok"),
    [
      { index: 4, address: "https://example.com/a" },
      { index: 31, address: "https://en.wikipedia.org/wiki/Foo_(bar)" },
    ],
  );
});

test("ends an address where CJK punctuation resumes the sentence", () => {
  assert.deepEqual(
    urlsInText("详见https://example.com/文档，然后www.example.org。").map((url) => url.address),
    ["https://example.com/文档", "www.example.org"],
  );
});
