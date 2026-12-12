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
