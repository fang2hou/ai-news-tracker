import assert from "node:assert/strict";
import { test } from "node:test";

import { submittedLink } from "./link.ts";

test("a link is kept without its fragment and tracking parameters, its parameters sorted and its host in lower case", () => {
  assert.deepEqual(
    submittedLink("  https://Blog.Example.com/posts/agents?b=2&utm_source=x&a=1#top "),
    {
      url: "https://blog.example.com/posts/agents?a=1&b=2",
      host: "blog.example.com",
      xPost: null,
    },
  );
  assert.equal(
    submittedLink("https://blog.example.com/posts/agents?UTM_Medium=feed")?.url,
    "https://blog.example.com/posts/agents",
  );
  assert.equal(submittedLink("http://blog.example.com")?.url, "http://blog.example.com/");
  assert.equal(submittedLink("https://bücher.example.com/a")?.host, "xn--bcher-kva.example.com");
});

test("an X post is kept by its status alone, whatever the handle, host or casing", () => {
  const kept = {
    url: "https://x.com/i/status/1900000000000000003",
    host: "x.com",
    xPost: "1900000000000000003",
  };
  for (const link of [
    "https://x.com/toolsmith/status/1900000000000000003",
    "https://twitter.com/ToolSmith/status/1900000000000000003?s=20&t=abc",
    "https://mobile.twitter.com/other/statuses/1900000000000000003/photo/1",
    "https://www.x.com/i/status/1900000000000000003#reply",
  ]) {
    assert.deepEqual(submittedLink(link), kept, link);
  }
  assert.equal(submittedLink("https://x.com/toolsmith")?.xPost, null);
});

test("only a public http or https page on its default port is taken", () => {
  for (const link of [
    "",
    "example",
    "ftp://files.example.com/a",
    "javascript:alert(1)",
    "https://user:pass@blog.example.com/",
    "https://user@blog.example.com/",
    "https://blog.example.com:8443/a",
    "https://localhost/a",
    "https://printer.local/",
    "https://wiki.internal/a",
    "https://router.home.arpa/",
    "https://intranet/",
    "https://10.0.0.7/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://0x7f.1/",
    "https://blog.example.com/a b",
    "https://blog.example.com/a\\b",
    `https://blog.example.com/${"a".repeat(2048)}`,
  ]) {
    assert.equal(submittedLink(link), null, link);
  }
});
