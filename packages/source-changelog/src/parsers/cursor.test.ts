import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PARSERS } from "./index.ts";

const fixture = readFileSync(new URL("../../fixtures/cursor.rss.txt", import.meta.url), "utf8");

const item = (slug: string, extra = "") => `<item>
  <title>Cursor Router ${slug}</title>
  <link>https://cursor.com/changelog/${slug}</link>
  <guid isPermaLink="true">https://cursor.com/changelog/${slug}</guid>
  <pubDate>Wed, 22 Jul 2026 12:00:00 GMT</pubDate>
  <content:encoded><![CDATA[<p>Routes <strong>every</strong> prompt.</p><ul><li>Nested.<ul><li>Deeper.</li></ul></li></ul>]]></content:encoded>${extra}
</item>`;
const feed = (...items: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Cursor Changelog</title>\n${items.join("\n")}\n</channel></rss>\n`;

test("Cursor: every post on the saved feed, newest first, told apart by its slug", () => {
  const releases = PARSERS.cursor.parse(fixture);
  assert.equal(PARSERS.cursor.ordering, "date");
  assert.deepEqual(
    releases.map(({ marker, label, surface, version, publishedAt }) => ({
      marker,
      label,
      surface,
      version,
      publishedAt,
    })),
    [
      {
        marker: "build-live-apps",
        label: "Build Live Apps in Cursor",
        surface: null,
        version: null,
        publishedAt: Date.UTC(2026, 10, 5),
      },
      {
        marker: "agent-sdk",
        label: "Cursor: Agent SDK",
        surface: null,
        version: null,
        publishedAt: Date.UTC(2026, 9, 20),
      },
      {
        marker: "origin-app-marketplace",
        label: "Cursor: Origin App Marketplace",
        surface: null,
        version: null,
        publishedAt: Date.UTC(2026, 9, 13),
      },
    ],
  );
  const notes = releases[0]?.notes ?? "";
  assert.ok(notes.startsWith("Agents have lowered the cost of writing code"));
  assert.ok(notes.includes("## How it works"));
  assert.ok(notes.includes("- Internal ops tools for event registration"));
  assert.ok(notes.includes("kick off a cloud agent and tell it"));
  for (const { notes: text } of releases)
    assert.doesNotMatch(text, /https?:|<\/?(?:p|a|ul|li|h2|figure|video|img)\b/u);
});

test("Cursor: a paragraph of escaped media markup is dropped, and its neighbors stay", () => {
  const media =
    "<p>&lt;figure&gt;&lt;img src=&quot;https://example.com/a.png&quot; alt=&quot;A&quot; /&gt;&lt;figcaption&gt;Caption&lt;/figcaption&gt;&lt;/figure&gt;</p>";
  const [release] = PARSERS.cursor.parse(
    feed(
      item("router").replace("<p>Routes", `${media}\n<p>Routes`).replace("]]>", `\n${media}]]>`),
    ),
  );
  assert.ok(release?.notes.startsWith("Routes **every** prompt."));
  assert.doesNotMatch(release?.notes ?? "", /figure|Caption|example\.com/u);
});

test("Cursor: a title that names the product is left as it is, and entities are decoded", () => {
  const [named, plain] = PARSERS.cursor.parse(
    feed(
      item("router"),
      item("side-chat").replace("Cursor Router side-chat", "Side Chats &amp; Search"),
    ),
  );
  assert.equal(named?.label, "Cursor Router router");
  assert.equal(plain?.label, "Cursor: Side Chats & Search");
  assert.equal(named?.publishedAt, Date.parse("2026-07-22T12:00:00Z"));
  assert.ok(named?.notes.includes("Routes **every** prompt."));
  assert.ok(named?.notes.includes("Deeper."));
});

test("Cursor: a page that is not the feed, or only part of it, fails instead of reading as empty", () => {
  for (const text of [
    "<!DOCTYPE html><html><body>Down for maintenance</body></html>",
    "",
    feed(item("a")).replace("</rss>", ""),
    feed(item("a")).replace("</item>", ""),
    feed(item("a")).slice(0, -40),
  ]) {
    assert.throws(() => PARSERS.cursor.parse(text), { code: "invalid_response" });
  }
  assert.deepEqual(PARSERS.cursor.parse(feed()), []);
});

test("Cursor: a post with a missing or malformed part, or a repeated address, fails the feed", () => {
  const good = item("router");
  for (const bad of [
    good.replace("<title>Cursor Router router</title>", ""),
    good.replace(/<pubDate>.*<\/pubDate>/u, "<pubDate>yesterday</pubDate>"),
    good.replace(/<pubDate>.*<\/pubDate>/u, ""),
    good.replace("https://cursor.com/changelog/router", "https://cursor.com/pricing"),
    good.replace("https://cursor.com/changelog/router", "https://example.com/changelog/router"),
    good.replace(/<link>.*<\/link>/u, ""),
    good.replace(/<content:encoded>[\s\S]*<\/content:encoded>/u, ""),
    good.replace(/<!\[CDATA\[[\s\S]*\]\]>/u, "<![CDATA[<img src=x>]]>"),
  ]) {
    assert.throws(() => PARSERS.cursor.parse(feed(item("first"), bad)), {
      code: "invalid_response",
    });
  }
  assert.throws(() => PARSERS.cursor.parse(feed(good, good)), {
    code: "invalid_response",
    details: { marker: "router" },
  });
});

test("Cursor: a malformed element anywhere in the feed fails it, as does text or a second root around it", () => {
  const good = item("router");
  for (const text of [
    feed(good.replace("</item>", "<description>Unclosed</item>")),
    feed(good.replace("<title>", "<title><b>")),
    feed(good.replace("</guid>", "</title>")),
    feed(good).replace("<channel>", "<channel><oops>"),
    feed(good).replace("Cursor Changelog", "a < b"),
    feed(good) + "<rss></rss>",
    feed(good) + "trailing text",
    `<item>${good}</item>`,
    `<rss><item>${good}</item></rss>`,
    feed(good).replace("]]>", ""),
    feed(good).replace("<content:encoded>", "<!-- <content:encoded>"),
    feed(
      good.replace("<title>Cursor Router router</title>", "<description <unused>x</description>"),
    ),
    feed(good.replace("</title>", '</title attr="x">')),
    feed(good.replace("<guid", '<guid a="<b>"')),
    feed(good, "<item/>"),
    feed(good, "<item />"),
    feed(good, '<item id="a"></item>'),
  ]) {
    assert.throws(() => PARSERS.cursor.parse(text), { code: "invalid_response" });
  }
});

test("Cursor: a post inside an XML comment is not a post, and a comment inside a post's HTML is notes", () => {
  const releases = PARSERS.cursor.parse(
    feed(
      `<!-- ${item("old")} -->`,
      item("router").replace("<p>Routes", "<!-- <item></item> --><p>Routes"),
    ),
  );
  assert.deepEqual(
    releases.map((release) => release.marker),
    ["router"],
  );
  assert.ok(releases[0]?.notes.startsWith("Routes **every** prompt."));
  assert.deepEqual(PARSERS.cursor.parse(feed(`<!-- ${item("old")} -->`)), []);
});

const dated = (date: string) =>
  feed(item("router").replace(/<pubDate>.*<\/pubDate>/u, `<pubDate>${date}</pubDate>`));

const at = (date: string) => PARSERS.cursor.parse(dated(date))[0]?.publishedAt;

test("Cursor: dates are real calendar dates, in GMT or with an offset", () => {
  assert.equal(at("Fri, 06 Nov 2026 23:59:00 GMT"), Date.UTC(2026, 10, 6, 23, 59));
  assert.equal(at("6 Nov 2026 08:30 +0900"), Date.UTC(2026, 10, 5, 23, 30));
  assert.equal(at("Thu, 29 Feb 2024 12:00:00 GMT"), Date.UTC(2024, 1, 29, 12));
  for (const date of [
    "Sat, 31 Feb 2026 00:00:00 GMT",
    "Thu, 29 Feb 2026 00:00:00 GMT",
    "Mon, 31 Nov 2026 00:00:00 GMT",
    "Mon, 07 Dec 2026 24:00:00 GMT",
    "Mon, 07 Dec 2026 12:60:00 GMT",
    "Mon, 07 Dec 2026 12:00:61 GMT",
    "Mon, 00 Dec 2026 00:00:00 GMT",
    "2026-12-07T00:00:00Z",
    "Mon, 07 Dec 2026",
  ]) {
    assert.throws(() => PARSERS.cursor.parse(dated(date)), { code: "invalid_response" }, date);
  }
});

test("Cursor: a comment and a CDATA section are read left to right, each ignoring the other's opener", () => {
  const first = item("first");
  const second = item("second");
  const releases = PARSERS.cursor.parse(
    feed(
      first,
      `<!-- <item><![CDATA[</item> -->`,
      second.replace("<p>Routes", "<!-- x --><p>Routes"),
    ),
  );
  assert.deepEqual(
    releases.map((release) => release.marker),
    ["first", "second"],
  );
  const inside = item("inside").replace("]]>", "<!-- ]]>");
  assert.deepEqual(
    PARSERS.cursor.parse(feed(inside)).map((release) => release.marker),
    ["inside"],
  );
});

test("Cursor: a timezone offset is a real one", () => {
  assert.equal(
    PARSERS.cursor.parse(dated("6 Nov 2026 08:30 -1259"))[0]?.publishedAt,
    Date.UTC(2026, 10, 6, 21, 29),
  );
  for (const offset of ["+1260", "+2400", "-0060", "+0960", "+09:00"]) {
    assert.throws(() => PARSERS.cursor.parse(dated(`6 Nov 2026 08:30 ${offset}`)), {
      code: "invalid_response",
    });
  }
});

test("Cursor: a post's tags may carry trailing whitespace, and none is dropped", () => {
  const spaced = item("second").replace("<item>", "<item >").replace("</item>", "</item >");
  assert.deepEqual(
    PARSERS.cursor.parse(feed(item("first"), spaced, item("third"))).map((post) => post.marker),
    ["first", "second", "third"],
  );
  assert.deepEqual(
    PARSERS.cursor.parse(feed(item("first"), spaced.replace("</item >", "</item\n>"))).length,
    2,
  );
});
