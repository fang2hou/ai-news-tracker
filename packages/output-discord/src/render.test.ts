import assert from "node:assert/strict";
import { test } from "node:test";

import type { Block, Document, OutputMessage, Tier } from "@tracker/engine";
import { pack } from "@tracker/locale";

import { limitViolations } from "./limits.ts";
import type { Embed, WebhookPayload } from "./limits.ts";
import { renderCard, renderNotice } from "./render.ts";

const en = pack("en");
const ja = pack("ja");
const zh = pack("zh-CN");

function message(
  document: Partial<Document> = {},
  extra: Partial<Pick<OutputMessage, "origin" | "tier" | "updated">> = {},
): OutputMessage {
  return {
    entry: {
      id: "e1",
      source: "changelog",
      url: "https://example.com/entry",
      title: "Entry title",
      tags: [],
      publishedAt: Date.UTC(2026, 10, 30, 12),
    },
    origin: extra.origin ?? {
      name: "Tool",
      iconUrl: "https://news.example.org/assets/icons/tool.png",
    },
    document: {
      headline: "Tool 2.0",
      summary: "A short summary.",
      blocks: [],
      links: { source: "https://example.com/releases/2.0" },
      ...document,
    },
    tier: extra.tier ?? 2,
    detailUrl: "https://news.example.org/e/e1",
    updated: extra.updated ?? false,
  };
}

function payloadOf(msg: OutputMessage, locale = en): WebhookPayload {
  const payload = renderCard(msg, locale);
  assert.deepEqual(limitViolations(payload), []);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  return payload;
}

function embedOf(msg: OutputMessage, locale = en): Embed {
  return payloadOf(msg, locale).embeds[0];
}

const changelog: Block = {
  kind: "points",
  title: "What changes",
  items: [
    {
      text: "Flag `--old` removed",
      label: "Breaking",
      mark: "⚠️",
      strong: true,
      note: "Scripts using it fail.",
    },
    {
      text: "Background tasks",
      label: "New",
      mark: "✨",
      note: "Long jobs survive a closed terminal.",
    },
    { text: "Hook ordering", label: "New", mark: "✨", note: "\u0007" },
    { text: "A stall in long sessions", label: "Fixed", mark: "🔧" },
  ],
};

test("the card says where the entry came from, links its page, and carries the summary", () => {
  const embed = embedOf(message());
  assert.deepEqual(embed.author, {
    name: "Tool",
    icon_url: "https://news.example.org/assets/icons/tool.png",
  });
  assert.equal(embed.title, "Tool 2.0");
  assert.equal(embed.url, "https://news.example.org/e/e1");
  assert.equal(embed.description, "A short summary.");
  assert.equal(embed.fields, undefined);
  assert.equal(embed.footer, undefined);
  assert.equal(embed.timestamp, undefined);
});

test("the tier is not on the card: the same text and accent for every tier", () => {
  const cards = ([1, 2, 3] as const).map((tier: Tier) =>
    payloadOf(message({ blocks: [changelog] }, { tier })),
  );
  assert.deepEqual(cards[0], cards[1]);
  assert.deepEqual(cards[1], cards[2]);
  const text = JSON.stringify(cards[2]);
  for (const id of ["en", "ja", "zh-CN"] as const) {
    const locale = pack(id);
    for (const tier of [1, 2, 3] as const) {
      assert.equal(
        JSON.stringify(payloadOf(message({}, { tier }), locale)).includes(
          locale.label(`site.tier.${tier}`),
        ),
        false,
      );
    }
  }
  assert.ok(!text.includes("Must read"));
});

test("a changelog's points sit in groups under their marks, with no label on each point", () => {
  const embed = embedOf(message({ blocks: [changelog] }));
  assert.equal(
    embed.description,
    [
      "A short summary.",
      "",
      "⚠️ **Breaking**",
      "- Flag `--old` removed",
      "> 💡 **AI take:** Scripts using it fail.",
      "",
      "✨ **New**",
      "- Background tasks",
      "> 💡 **AI take:** Long jobs survive a closed terminal.",
      "- Hook ordering",
      "",
      "🔧 **Fixed**",
      "- A stall in long sessions",
    ].join("\n"),
  );
});

test("a document stored before marks keeps its groups, headed by plain labels", () => {
  const old: Block = {
    kind: "points",
    title: "What changes",
    items: [
      { text: "Background tasks", label: "New" },
      { text: "A stall", label: "Fixed" },
    ],
  };
  assert.equal(
    embedOf(message({ blocks: [old] })).description,
    "A short summary.\n\n**New**\n- Background tasks\n\n**Fixed**\n- A stall",
  );
});

test("every reading sits right under the point it reads", () => {
  const block: Block = {
    kind: "points",
    items: [
      { text: "First", note: "On first." },
      { text: "Second", note: "On second." },
      { text: "Third", note: "On third.", strong: true },
    ],
  };
  assert.equal(
    embedOf(message({ blocks: [block] }), ja).description,
    [
      "A short summary.",
      "",
      "**📌 要点**",
      "- First",
      "> 💡 **AI解説：**On first.",
      "- Second",
      "> 💡 **AI解説：**On second.",
      "- Third",
      "> 💡 **AI解説：**On third.",
    ].join("\n"),
  );
});

test("a card too long for Discord drops points from the end, each with its reading", () => {
  const items = Array.from({ length: 24 }, (_, index) => ({
    text: `Point ${index} ${"p".repeat(280)}`,
    note: `Reading ${index} ${"r".repeat(280)}`,
  }));
  const embed = embedOf(
    message({
      blocks: [
        { kind: "points", items },
        { kind: "discussion", summary: "Split views.", stances: [] },
      ],
    }),
  );
  const description = embed.description ?? "";
  assert.ok(description.length <= 4096);
  assert.ok(description.startsWith("A short summary."));
  assert.ok(description.endsWith("**💬 In the comments**\nSplit views."));
  const shown = description.split("\n").filter((line) => line.startsWith("- Point "));
  const readings = description.split("\n").filter((line) => line.startsWith("> "));
  assert.ok(shown.length > 0 && shown.length < items.length);
  assert.equal(readings.length, shown.length);
  assert.ok(shown.every((line, index) => line.startsWith(`- Point ${index} `)));
});

test("a discussion shows what the comments say, without its stances, and opens the thread", () => {
  const msg = message(
    {
      blocks: [
        { kind: "points", items: [{ text: "a" }, { text: "b" }, { text: "c" }] },
        {
          kind: "discussion",
          summary: "Most want a longer default.",
          stances: [{ label: "For", text: "Builds take longer." }],
        },
      ],
      links: {
        source: "https://www.requesty.ai/blog/cache",
        discussion: "https://news.ycombinator.com/item?id=1",
      },
    },
    {
      origin: {
        name: "Hacker News",
        iconUrl: "https://news.example.org/assets/icons/ycombinator.png",
      },
    },
  );
  const payload = payloadOf(msg, ja);
  const [embed] = payload.embeds;
  assert.equal(embed.author?.name, "Hacker News　requesty.ai の記事");
  assert.equal(
    embed.description,
    "A short summary.\n\n**📌 要点**\n- a\n- b\n- c\n\n**💬 コメント欄**\nMost want a longer default.",
  );
  assert.ok(!JSON.stringify(payload).includes("Builds take longer"));
  assert.deepEqual(payload.components, [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 5,
          label: "原文",
          url: "https://www.requesty.ai/blog/cache",
          emoji: { name: "🔗" },
        },
        {
          type: 2,
          style: 5,
          label: "議論",
          url: "https://news.ycombinator.com/item?id=1",
          emoji: { name: "💬" },
        },
      ],
    },
  ]);
});

test("a submission names who sent it in, above the card, and has no icon to show", () => {
  const msg = message(
    { attribution: "Kenta" },
    { origin: { name: "anthropic.com", iconUrl: null } },
  );
  assert.equal(payloadOf(msg, ja).content, "Kenta さんが投稿");
  assert.equal(payloadOf(msg, zh).content, "由 Kenta 投稿");
  assert.equal(payloadOf(msg).content, "Submitted by Kenta");
  assert.deepEqual(embedOf(msg).author, { name: "anthropic.com" });
  assert.equal(payloadOf(message()).content, undefined);
});

test("an update posted anew is marked above the card, before the submitter", () => {
  assert.equal(payloadOf(message({}, { updated: true }), zh).content, "🔄 内容已更新");
  assert.equal(payloadOf(message({}, { updated: true }), ja).content, "🔄 内容を更新しました");
  assert.equal(
    payloadOf(message({ attribution: "Kenta" }, { updated: true })).content,
    "🔄 Updated\nSubmitted by Kenta",
  );
});

test("buttons say only what they open, in each locale", () => {
  for (const [locale, label] of [
    [en, "Source"],
    [ja, "原文"],
    [zh, "原文"],
  ] as const) {
    assert.deepEqual(
      payloadOf(message(), locale).components?.[0].components.map((one) => one.label),
      [label],
    );
  }
});

test("document text cannot mention, link or break the layout", () => {
  const hostile = "@everyone <@&1> [x](https://evil.example) # h ||s|| `ok`";
  const payload = payloadOf(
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
        { kind: "discussion", summary: hostile, stances: [] },
      ],
    }),
  );
  const [embed] = payload.embeds;
  for (const text of [embed.title, embed.description ?? "", payload.content ?? ""]) {
    assert.ok(!/@(everyone|here)/u.test(text), text);
    assert.ok(!/(?<!\\)<@/u.test(text), text);
    assert.ok(!text.includes("https://evil"), text);
    assert.ok(!/(?<!\\)\[x/u.test(text), text);
    assert.ok(!/(?<!\\)\|\|/u.test(text), text);
  }
  assert.equal(embed.title.includes("`ok`"), false);
  assert.ok(embed.description?.includes("`ok`"));
});

function sourceButton(msg: OutputMessage): string | undefined {
  return payloadOf(msg).components?.[0].components[0]?.url;
}

test("links come only from program-owned fields", () => {
  assert.equal(
    sourceButton(message({ links: { source: "https://example.com/a_(b)" } })),
    "https://example.com/a_%28b%29",
  );
  assert.equal(
    sourceButton(message({ links: { source: "javascript:alert(1)" } })),
    "https://example.com/entry",
  );
  assert.deepEqual(
    embedOf(message({}, { origin: { name: "Tool", iconUrl: "javascript:x" } })).author,
    { name: "Tool" },
  );
  assert.throws(() => renderCard({ ...message(), detailUrl: "ftp://x" }, en), {
    code: "invalid_data",
  });
});

test("a headline that cleans to nothing falls back to the entry title", () => {
  assert.equal(embedOf(message({ headline: "\u0007‮" })).title, "Entry title");
});

test("a long headline uses the full Discord title limit", () => {
  const embed = embedOf(message({ headline: "R".repeat(300) }));
  assert.equal(embed.title, `${"R".repeat(255)}…`);
});

test("a part that cleans to nothing leaves no heading behind", () => {
  const embed = embedOf(message({ blocks: [{ kind: "points", items: [{ text: "\u0007" }] }] }));
  assert.equal(embed.description, "A short summary.");
});

test("no separator dot appears on any card", () => {
  const msg = message({ blocks: [changelog], attribution: "alice" });
  for (const locale of [en, ja, zh])
    assert.ok(!JSON.stringify(payloadOf(msg, locale)).includes("·"));
});

// A deterministic generator, so a failing case can be replayed.
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const PIECES = [
  "a",
  " ",
  "@",
  "*",
  "|",
  "<",
  ">",
  "[",
  "]",
  "(",
  ")",
  "#",
  "😀",
  "👩‍💻",
  "\n",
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
    switch (int(2)) {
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
              ...(label === undefined ? {} : { label, mark: "✨" }),
              ...(next() < 0.2 ? { strong: true } : {}),
            };
          }),
        };
      default:
        return { kind: "discussion", summary: text(), stances: [] };
    }
  };
  const locales = [zh, ja, en];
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
      {
        origin: {
          name: text(),
          iconUrl: next() < 0.5 ? null : `https://example.com/${"i".repeat(int(3000))}.png`,
        },
      },
    );
    assert.deepEqual(limitViolations(renderCard(msg, locales[int(3)] ?? en)), [], `run ${run}`);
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
