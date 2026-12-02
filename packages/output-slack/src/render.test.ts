import assert from "node:assert/strict";
import { test } from "node:test";

import type { Block, Document, OutputMessage, Tier } from "@tracker/engine";
import { pack } from "@tracker/locale";

import { SLACK_LIMITS, limitViolations } from "./limits.ts";
import type { MrkdwnText, SlackBlock, SlackPayload } from "./limits.ts";
import { renderMessage, renderNotice } from "./render.ts";

const ZWSP = "​";
const en = pack("en");

function message(document: Partial<Document> = {}, tier: Tier = 2): OutputMessage {
  return {
    entry: {
      id: "e1",
      source: "changelog",
      url: "https://example.com/entry",
      title: "Entry title",
      tags: [],
      publishedAt: Date.UTC(2026, 10, 30, 12),
    },
    document: {
      headline: "Tool 2.0 ships",
      summary: "A short summary.",
      blocks: [],
      links: { source: "https://example.com/releases/2.0" },
      ...document,
    },
    tier,
    detailUrl: "https://news.example.org/e/e1",
  };
}

function render(msg: OutputMessage, locale = en): SlackPayload {
  const payload = renderMessage(msg, locale);
  assert.deepEqual(limitViolations(payload), []);
  assert.equal(payload.unfurl_links, false);
  assert.equal(payload.unfurl_media, false);
  return payload;
}

function texts(block: SlackBlock | undefined): string[] {
  if (block === undefined) return [];
  return block.type === "section" ? [block.text.text] : block.elements.map((one) => one.text);
}

function every(payload: SlackPayload): MrkdwnText[] {
  return payload.blocks.flatMap((block) =>
    block.type === "section" ? [block.text] : [...block.elements],
  );
}

test("the message carries the linked title, tier, time, summary and the source link", () => {
  const payload = render(message());
  assert.equal(payload.text, "Tool 2.0 ships");
  assert.deepEqual(
    payload.blocks.map((block) => texts(block)),
    [
      ["*<https://news.example.org/e/e1|Tool 2.0 ships>*"],
      [
        "Important",
        `<!date^${Date.UTC(2026, 10, 30, 12) / 1000}^{date_short_pretty} {time}|2026-11-30T12:00:00Z>`,
      ],
      ["*AI insight:* A short summary."],
      ["Read source <https://example.com/releases/2.0|example.com/releases/2.0>"],
    ],
  );
  for (const text of every(payload)) {
    assert.equal(text.type, "mrkdwn");
    assert.equal(text.verbatim, true);
  }
});

test("the tier label follows the tier, and the attribution and discussion link are added", () => {
  for (const tier of [1, 2, 3] as const) {
    assert.equal(texts(render(message({}, tier)).blocks[1])[0], en.label(`site.tier.${tier}`));
  }
  const payload = render(
    message({
      attribution: "Ada <@U1>",
      links: {
        source: "https://example.com/a",
        discussion: "https://news.ycombinator.com/item?id=1&x=2",
      },
    }),
  );
  assert.equal(texts(payload.blocks[1])[2], `Via Ada &lt;@${ZWSP}U1&gt;`);
  assert.deepEqual(texts(payload.blocks.at(-1)), [
    "Read source <https://example.com/a|example.com/a>",
    "Open the discussion <https://news.ycombinator.com/item?id=1&amp;x=2|news.ycombinator.com/item?id=1&amp;x=2>",
  ]);
});

test("every block kind renders in order with its labels", () => {
  const blocks: Block[] = [
    {
      kind: "points",
      items: [
        { text: "First point", label: "New", note: "Why it matters" },
        { text: "Second point" },
      ],
    },
    {
      kind: "discussion",
      summary: "People agree.",
      stances: [{ label: "For", text: "It is fast", quote: "so fast" }],
    },
    { kind: "quote", text: "A quoted line", source: "The author" },
  ];
  const payload = render(message({ blocks }));
  assert.deepEqual(
    payload.blocks.slice(3, 6).map((block) => texts(block)[0]),
    [
      "*💬 What it says*\n• *New* · First point\n      _Why it matters_\n• Second point",
      "*👥 What the community thinks*\nPeople agree.\n• *For* · It is fast\n      _so fast_",
      "*📝 Quote*\n> A quoted line\n— The author",
    ],
  );
});

test("document text cannot link, mention or format, and links come only from owned fields", () => {
  const payload = render(
    message({
      headline: "<https://evil.example|click> @here *x*",
      summary: "go to https://evil.example <!channel>",
      blocks: [{ kind: "points", items: [{ text: "<!everyone> & www.evil.example" }] }],
      links: { source: "javascript:alert(1)" },
    }),
  );
  const all = every(payload)
    .map((one) => one.text)
    .join("\n");
  assert.ok(
    !all.includes("<!here>") && !all.includes("<!channel>") && !all.includes("<!everyone>"),
  );
  assert.ok(!all.includes("https://evil"));
  assert.ok(!all.includes("@here"));
  const links = [...all.matchAll(/<(http[^|>]+)\|/gu)].map((match) => match[1]);
  assert.deepEqual(
    links.toSorted((a, b) => (a ?? "").localeCompare(b ?? "")),
    ["https://example.com/entry", "https://news.example.org/e/e1"],
  );
});

test("a link that could end the markup early is encoded", () => {
  const payload = render(message({ links: { source: "https://example.com/a|b>c<d" } }));
  assert.match(texts(payload.blocks.at(-1))[0] ?? "", /<https:\/\/example\.com\/a%7Cb%3Ec%3Cd\|/u);
});

test("long content is cut in order: blocks after the first cut one are dropped", () => {
  const long = "word ".repeat(400);
  const payload = render(
    message({
      summary: long,
      blocks: [
        { kind: "points", items: Array.from({ length: 30 }, (_, i) => ({ text: `${i} ${long}` })) },
        { kind: "quote", text: "never shown" },
      ],
    }),
  );
  const all = every(payload)
    .map((one) => one.text)
    .join("\n");
  assert.ok(!all.includes("never shown"));
  assert.ok(all.includes("…"));
  assert.match(texts(payload.blocks.at(-1))[0] ?? "", /^Read source/u);
});

test("at most the block limit, with the links kept last", () => {
  const blocks: Block[] = Array.from({ length: 80 }, (_, i) => ({ kind: "quote", text: `q${i}` }));
  const payload = render(message({ blocks }));
  assert.equal(payload.blocks.length, SLACK_LIMITS.blocks);
  assert.match(texts(payload.blocks.at(-1))[0] ?? "", /^Read source/u);
});

test("the headline falls back to the entry title, and an entry with neither is refused", () => {
  assert.equal(render(message({ headline: "  " })).text, "Entry title");
  const none = message({ headline: " " });
  assert.throws(() => renderMessage({ ...none, entry: { ...none.entry, title: "" } }, en), {
    code: "invalid_data",
  });
  assert.throws(() => renderMessage({ ...message(), detailUrl: "ftp://x/y" }, en), {
    code: "invalid_data",
  });
});

test("labels follow the locale", () => {
  const payload = render(message(), pack("ja"));
  assert.equal(texts(payload.blocks[1])[0], pack("ja").label("site.tier.2"));
  assert.match(texts(payload.blocks[2])[0] ?? "", /^\*AI解説：\*/u);
});

test("a notice is a marked status with its time and no link", () => {
  const now = Date.UTC(2026, 11, 1);
  const problem = renderNotice(
    { title: "Source <x> failing", body: "line 1\nline 2 @here", severity: "problem" },
    now,
  );
  assert.deepEqual(limitViolations(problem), []);
  assert.equal(problem.text, "🚨 Source &lt;x&gt; failing");
  assert.deepEqual(
    problem.blocks.map((block) => texts(block)),
    [
      ["🚨 *Source &lt;x&gt; failing*"],
      [`line 1\nline 2 @${ZWSP}here`],
      [`<!date^${now / 1000}^{date_short_pretty} {time}|2026-12-01T00:00:00Z>`],
    ],
  );
  const recovered = renderNotice({ title: "", body: "", severity: "recovered" }, now);
  assert.deepEqual(limitViolations(recovered), []);
  assert.equal(recovered.text, "✅");
  assert.equal(recovered.blocks.length, 2);
});

function section(text: string): SlackBlock {
  return { type: "section", text: { type: "mrkdwn", text, verbatim: true } };
}

test("limitViolations names every broken limit", () => {
  const problems = limitViolations({
    text: " ",
    blocks: [
      ...Array.from({ length: 50 }, () => section("x")),
      section("y".repeat(3001)),
      { type: "context", elements: [] },
    ],
    unfurl_links: false,
    unfurl_media: false,
  });
  assert.deepEqual(problems, [
    "text is empty",
    "more than 50 blocks",
    "block 50 text is longer than 3000",
    "block 51 has no elements",
  ]);
});
