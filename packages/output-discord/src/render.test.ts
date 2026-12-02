import assert from "node:assert/strict";
import { test } from "node:test";

import type { Block, Document, OutputMessage, Tier } from "@tracker/engine";
import { pack } from "@tracker/locale";

import { DISCORD_LIMITS, embedLength, limitViolations } from "./limits.ts";
import type { Embed } from "./limits.ts";
import { renderCard, renderNotice } from "./render.ts";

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
    origin: { name: "Tool", iconUrl: null },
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

function embedOf(msg: OutputMessage, locale = en): Embed {
  const payload = renderCard(msg, locale);
  assert.deepEqual(limitViolations(payload), []);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  return payload.embeds[0];
}

test("the card carries title, tier, summary, timestamp and the source link", () => {
  const embed = embedOf(message());
  assert.equal(embed.title, "Tool 2.0 ships");
  assert.equal(embed.url, "https://news.example.org/e/e1");
  assert.deepEqual(embed.author, { name: "Important" });
  assert.equal(embed.timestamp, "2026-11-30T12:00:00.000Z");
  assert.equal(embed.description, `AI insight: A short summary.${"\n" + ZWSP}`);
  assert.deepEqual(embed.fields, [
    { name: "Read source", value: "[example.com/releases/2.0](https://example.com/releases/2.0)" },
  ]);
  assert.equal(embed.footer, undefined);
});

test("the tier label and colour follow the tier", () => {
  const colors = new Set<number>();
  for (const tier of [1, 2, 3] as const) {
    const embed = embedOf(message({}, tier));
    assert.equal(embed.author?.name, en.label(`site.tier.${tier}`));
    colors.add(embed.color);
  }
  assert.equal(colors.size, 3);
});

test("a points block lists items with labels and notes as subtext", () => {
  const block: Block = {
    kind: "points",
    items: [{ text: "New flag", label: "New", note: "Saves a step" }, { text: "Old API removed" }],
  };
  const [field] = embedOf(message({ blocks: [block] })).fields ?? [];
  assert.deepEqual(field, {
    name: en.label("card.points"),
    value: `- **New** · New flag\n-# Saves a step\n- Old API removed${"\n" + ZWSP}`,
  });
  const titled = embedOf(message({ blocks: [{ ...block, title: "Breaking_changes" }] }));
  assert.equal(titled.fields?.[0]?.name, "Breaking\\_changes");
});

test("a discussion block shows its summary and stances", () => {
  const block: Block = {
    kind: "discussion",
    summary: "Mixed reactions.",
    stances: [
      { label: "For", text: "Faster builds", quote: "It halved CI time" },
      { label: "Against", text: "Breaks plugins" },
    ],
  };
  const embed = embedOf(
    message({
      blocks: [block],
      links: {
        source: "https://example.com/a",
        discussion: "https://news.ycombinator.com/item?id=1",
      },
    }),
  );
  assert.deepEqual(embed.fields, [
    {
      name: "👥 What the community thinks",
      value: `Mixed reactions.\n- **For** · Faster builds\n-# It halved CI time\n- **Against** · Breaks plugins${"\n" + ZWSP}`,
    },
    { name: "Read source", value: "[example.com/a](https://example.com/a)" },
    {
      name: "Open the discussion",
      value: "[news.ycombinator.com/item?id=1](https://news.ycombinator.com/item?id=1)",
    },
  ]);
});

test("a quote block renders as a block quote with its source", () => {
  const embed = embedOf(
    message({ blocks: [{ kind: "quote", text: "We rewrote it.", source: "The team" }] }),
  );
  assert.deepEqual(embed.fields?.[0], {
    name: "📝 Quote",
    value: `> We rewrote it.\n-# — The team${"\n" + ZWSP}`,
  });
});

test("every locale labels the card in its own language", () => {
  const blocks: Block[] = [
    { kind: "points", items: [{ text: "x" }] },
    { kind: "discussion", summary: "y", stances: [] },
    { kind: "quote", text: "z" },
  ];
  for (const id of ["zh-CN", "ja", "en"] as const) {
    const locale = pack(id);
    const embed = embedOf(message({ blocks, attribution: "alice" }, 3), locale);
    assert.equal(embed.author?.name, locale.label("site.tier.3"));
    assert.ok(embed.description?.startsWith(locale.label("card.summary")));
    assert.deepEqual(
      embed.fields?.map((field) => field.name),
      [
        locale.label("card.points"),
        locale.label("card.discussion"),
        locale.label("card.quote"),
        locale.label("card.readOriginal"),
      ],
    );
    assert.equal(embed.footer?.text, locale.label("card.via", { name: "alice" }));
  }
  assert.equal(embedOf(message({}, 3), pack("ja")).author?.name, "必読");
  assert.equal(embedOf(message({}, 3), pack("zh-CN")).author?.name, "必读");
});

test("document text cannot mention, link or break the layout", () => {
  const hostile = "@everyone <@&1> [x](https://evil.example) # h ||s|| `ok`";
  const embed = embedOf(
    message({
      headline: hostile,
      summary: hostile,
      attribution: "@here https://evil.example",
      blocks: [
        {
          kind: "points",
          title: hostile,
          items: [{ text: hostile, label: hostile, note: hostile }],
        },
        {
          kind: "discussion",
          summary: hostile,
          stances: [{ label: hostile, text: hostile, quote: hostile }],
        },
        { kind: "quote", text: hostile, source: hostile },
      ],
    }),
  );
  const texts = [
    embed.title,
    embed.description ?? "",
    embed.footer?.text ?? "",
    ...(embed.fields ?? []).slice(0, 3).flatMap((field) => [field.name, field.value]),
  ];
  for (const text of texts) {
    assert.ok(!/@(everyone|here)/u.test(text), text);
    assert.ok(!/(?<!\\)<@/u.test(text), text);
    assert.ok(!text.includes("https://evil"), text);
    assert.ok(!/(?<!\\)\[x/u.test(text), text);
    assert.ok(!/(?<!\\)\|\|/u.test(text), text);
  }
  assert.equal(embed.title.includes("`ok`"), false);
  assert.ok(embed.description?.includes("`ok`"));
});

test("links come only from program-owned fields and stay inside their masked link", () => {
  const embed = embedOf(message({ links: { source: "https://example.com/a_(b)" } }));
  assert.equal(
    embed.fields?.at(-1)?.value,
    "[example.com/a\\_%28b%29](https://example.com/a_%28b%29)",
  );
  const fallback = embedOf(message({ links: { source: "javascript:alert(1)" } }));
  assert.equal(fallback.fields?.at(-1)?.value, "[example.com/entry](https://example.com/entry)");
  assert.throws(() => renderCard({ ...message(), detailUrl: "ftp://x" }, en), {
    code: "invalid_data",
  });
});

test("a block that cleans to nothing is skipped, not the end of the card", () => {
  const embed = embedOf(
    message({
      blocks: [
        { kind: "quote", text: " " },
        { kind: "points", items: [{ text: "\u0007" }] },
        { kind: "quote", text: "kept" },
      ],
    }),
  );
  assert.deepEqual(
    embed.fields?.map((field) => field.name),
    ["📝 Quote", "Read source"],
  );
  assert.ok(embed.fields?.[0]?.value.startsWith("> kept"));
});

test("the footer names the attribution in each locale's own words", () => {
  assert.equal(embedOf(message({ attribution: "alice" })).footer?.text, "Via alice");
  assert.equal(
    embedOf(message({ attribution: "alice" }), pack("zh-CN")).footer?.text,
    "来自：alice",
  );
  assert.equal(
    embedOf(message({ attribution: "alice" }), pack("ja")).footer?.text,
    "投稿者：alice",
  );
});

test("a headline that cleans to nothing falls back to the entry title", () => {
  assert.equal(embedOf(message({ headline: "\u0007‮" })).title, "Entry title");
});

test("a long block is shortened and the blocks after it are dropped", () => {
  const long = "word ".repeat(200);
  const blocks: Block[] = [
    { kind: "points", items: Array.from({ length: 10 }, () => ({ text: long, note: long })) },
    { kind: "quote", text: "dropped" },
  ];
  const embed = embedOf(message({ blocks }));
  const [points, ...rest] = embed.fields ?? [];
  assert.ok(points !== undefined && points.value.length <= 1000);
  assert.ok(points.value.startsWith("- word"));
  assert.deepEqual(
    rest.map((field) => field.name),
    ["Read source"],
  );
});

test("a single item longer than the field is cut with an ellipsis", () => {
  const embed = embedOf(message({ blocks: [{ kind: "quote", text: "x".repeat(5000) }] }));
  const value = embed.fields?.[0]?.value ?? "";
  assert.ok(value.startsWith("> x"));
  assert.ok(value.includes("…"));
});

test("the summary is capped below the description limit", () => {
  const embed = embedOf(message({ summary: "y".repeat(10_000) }));
  assert.ok((embed.description?.length ?? 0) <= 2000);
  assert.ok(embed.description?.includes("…"));
});

test("at most 25 fields, the links always among them", () => {
  const blocks: Block[] = Array.from({ length: 40 }, (_, i) => ({ kind: "quote", text: `q${i}` }));
  const embed = embedOf(
    message({
      blocks,
      links: { source: "https://example.com/a", discussion: "https://example.com/d" },
    }),
  );
  assert.equal(embed.fields?.length, DISCORD_LIMITS.fields);
  assert.deepEqual(
    embed.fields?.slice(-2).map((field) => field.name),
    ["Read source", "Open the discussion"],
  );
});

test("the total across the embed stays within 6000 when every part is full", () => {
  const huge = "z".repeat(3000);
  const blocks: Block[] = Array.from({ length: 30 }, () => ({
    kind: "points",
    title: huge,
    items: [{ text: huge, label: huge }],
  }));
  const embed = embedOf(message({ headline: huge, summary: huge, attribution: huge, blocks }));
  assert.ok(embedLength(embed) <= DISCORD_LIMITS.embedTotal);
  assert.ok(embedLength(embed) > 5500, "the budget is used, not wasted");
});

// A small seeded generator, so a failure reproduces.
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const PIECES = [
  "a",
  "word ",
  " ",
  "\n",
  "*",
  "_",
  "~",
  "`",
  "|",
  "[",
  "]",
  "(",
  ")",
  "<",
  ">",
  "#",
  "\\",
  "@",
  "@everyone",
  "<@&1>",
  "https://x.example/",
  "www.",
  "- ",
  "1. ",
  "😀",
  "漢字",
  "かな",
  "‮",
  "\u0000",
  "`code`",
  "é",
  "​",
];

test("no generated card breaks a Discord limit", () => {
  const next = random(20_261_201);
  const int = (max: number): number => Math.floor(next() * max);
  const text = (): string => {
    const size = [1, 10, 200, 2000, 6000][int(5)] ?? 1;
    let out = "x";
    while (out.length < size) out += PIECES[int(PIECES.length)];
    return out;
  };
  const opt = (): string | undefined => (next() < 0.5 ? text() : undefined);
  const block = (): Block => {
    switch (int(3)) {
      case 0:
        return {
          kind: "points",
          ...(next() < 0.5 ? { title: text() } : {}),
          items: Array.from({ length: 1 + int(12) }, () => {
            const note = opt();
            const label = opt();
            return {
              text: text(),
              ...(note === undefined ? {} : { note }),
              ...(label === undefined ? {} : { label }),
            };
          }),
        };
      case 1:
        return {
          kind: "discussion",
          summary: text(),
          stances: Array.from({ length: int(8) }, () => {
            const quote = opt();
            return { label: text(), text: text(), ...(quote === undefined ? {} : { quote }) };
          }),
        };
      default: {
        const source = opt();
        return { kind: "quote", text: text(), ...(source === undefined ? {} : { source }) };
      }
    }
  };
  const locales = [pack("zh-CN"), pack("ja"), en];
  for (let run = 0; run < 300; run += 1) {
    const attribution = opt();
    const msg = message(
      {
        headline: text(),
        summary: text(),
        blocks: Array.from({ length: int(30) }, block),
        links: {
          source: `https://example.com/${"p".repeat(int(700))}`,
          ...(next() < 0.5 ? { discussion: "https://example.com/d?(x)" } : {}),
        },
        ...(attribution === undefined ? {} : { attribution }),
      },
      (1 + int(3)) as Tier,
    );
    const payload = renderCard(msg, locales[int(3)] ?? en);
    assert.deepEqual(limitViolations(payload), [], `run ${run}`);
    const notice = renderNotice(
      { title: text(), body: text(), severity: next() < 0.5 ? "problem" : "recovered" },
      0,
    );
    assert.deepEqual(limitViolations(notice), [], `notice ${run}`);
  }
});

test("a notice is a plain status card with no link", () => {
  const problem = renderNotice(
    { title: "Poll failing", body: "hn: timeout\n_since_ 3 runs", severity: "problem" },
    Date.UTC(2026, 0, 1),
  );
  assert.deepEqual(problem, {
    embeds: [
      {
        title: "🚨 Poll failing",
        color: 0xe0_3e_3e,
        timestamp: "2026-01-01T00:00:00.000Z",
        description: "hn: timeout\n\\_since\\_ 3 runs",
      },
    ],
    allowed_mentions: { parse: [] },
  });
  const recovered = renderNotice({ title: "Poll recovered", body: "", severity: "recovered" }, 0);
  assert.equal(recovered.embeds[0].title, "✅ Poll recovered");
  assert.equal(recovered.embeds[0].description, undefined);
});
