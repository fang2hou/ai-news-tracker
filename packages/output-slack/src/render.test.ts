import assert from "node:assert/strict";
import { test } from "node:test";

import type { Block, Document, OutputMessage, Tier } from "@tracker/engine";
import { pack } from "@tracker/locale";

import { limitViolations } from "./limits.ts";
import type { Button, RichPart, RichText, SlackBlock, SlackPayload } from "./limits.ts";
import { renderMessage, renderNotice } from "./render.ts";

const ZWSP = "​";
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

function render(msg: OutputMessage, locale = en, container = true): SlackPayload {
  const payload = renderMessage(msg, locale, { container });
  assert.deepEqual(limitViolations(payload), []);
  assert.equal(payload.unfurl_links, false);
  assert.equal(payload.unfurl_media, false);
  return payload;
}

function frame(payload: SlackPayload): Extract<SlackBlock, { type: "container" }> {
  const [block] = payload.blocks;
  assert.equal(payload.blocks.length, 1);
  assert.ok(block?.type === "container");
  return block;
}

function line(texts: readonly RichText[]): string {
  return texts
    .map((one) =>
      one.style?.bold === true
        ? `*${one.text}*`
        : one.style?.code === true
          ? `\`${one.text}\``
          : one.text,
    )
    .join("");
}

// A rich text block as lines a test can read: `- ` for a list item, `> ` for a quote.
function lines(block: SlackBlock | undefined): string[] {
  assert.ok(block?.type === "rich_text");
  return block.elements.flatMap((part: RichPart) => {
    if (part.type === "rich_text_list")
      return part.elements.map((item) => `- ${line(item.elements)}`);
    if (part.type === "rich_text_quote") return [`> ${line(part.elements)}`];
    return [line(part.elements)];
  });
}

function buttons(blocks: readonly SlackBlock[]): readonly Button[] {
  const actions = blocks.at(-1);
  assert.ok(actions?.type === "actions");
  return actions.elements;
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
    { text: "Background tasks", label: "New", mark: "✨", note: "Long jobs survive." },
    { text: "Hook ordering", label: "New", mark: "✨" },
    { text: "A stall", label: "Fixed", mark: "🔧" },
  ],
};

test("one container holds everything, headed by the source's icon and name", () => {
  const payload = render(message());
  const box = frame(payload);
  assert.deepEqual(box.title, { type: "plain_text", text: "Tool" });
  assert.deepEqual(box.icon, {
    type: "image",
    image_url: "https://news.example.org/assets/icons/tool.png",
    alt_text: "Tool",
  });
  assert.equal(box.subtitle, undefined);
  assert.equal(box.has_header_divider, true);
  assert.deepEqual(lines(box.child_blocks[0]), ["*Tool 2.0*"]);
  assert.deepEqual(lines(box.child_blocks[1]), ["A short summary."]);
  assert.equal(box.child_blocks.length, 3);
  assert.equal(payload.text, "Tool 2.0\nA short summary.");
});

test("the tier is not in the message: the same payload for every tier", () => {
  const [one, two, three] = ([1, 2, 3] as const).map((tier: Tier) =>
    render(message({ blocks: [changelog] }, { tier })),
  );
  assert.deepEqual(one, two);
  assert.deepEqual(two, three);
  for (const locale of [en, ja, zh]) {
    const text = JSON.stringify(render(message({}, { tier: 3 }), locale));
    for (const tier of [1, 2, 3] as const) {
      assert.equal(text.includes(locale.label(`site.tier.${tier}`)), false);
    }
  }
});

test("a changelog's points sit in groups under their marks, with no label on each point", () => {
  const box = frame(render(message({ blocks: [changelog] })));
  assert.deepEqual(lines(box.child_blocks[1]), ["A short summary.", "\n"]);
  assert.deepEqual(lines(box.child_blocks[2]), [
    "⚠️ *Breaking*",
    "- Flag `--old` removed",
    "> 💡 *AI take:* Scripts using it fail.",
    "\n",
  ]);
  assert.deepEqual(lines(box.child_blocks[3]), [
    "✨ *New*",
    "- Background tasks",
    "> 💡 *AI take:* Long jobs survive.",
    "- Hook ordering",
    "\n",
  ]);
  assert.deepEqual(lines(box.child_blocks[4]), ["🔧 *Fixed*", "- A stall"]);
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
  const box = frame(render(message({ blocks: [old] })));
  assert.deepEqual(lines(box.child_blocks[2]), ["*New*", "- Background tasks", "\n"]);
  assert.deepEqual(lines(box.child_blocks[3]), ["*Fixed*", "- A stall"]);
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
  const box = frame(render(message({ blocks: [block] }), ja));
  assert.deepEqual(lines(box.child_blocks[2]), [
    "*📌 要点*",
    "- First",
    "> 💡 *AI解説：*On first.",
    "- Second",
    "> 💡 *AI解説：*On second.",
    "- Third",
    "> 💡 *AI解説：*On third.",
  ]);
});

test("the flat Japanese layout marks each AI reading once", () => {
  const block: Block = {
    kind: "points",
    items: [
      { text: "First", note: "On first." },
      { text: "Second", note: "On second." },
    ],
  };
  const payload = render(message({ blocks: [block] }), ja, false);
  const quotes = payload.blocks.flatMap((item) =>
    item.type === "rich_text"
      ? item.elements.filter((part) => part.type === "rich_text_quote")
      : [],
  );
  assert.deepEqual(
    quotes.map((part) => line(part.elements)),
    ["💡 *AI解説：*On first.", "💡 *AI解説：*On second."],
  );
});

test("a message with more groups than a container holds drops points from the end", () => {
  const items = Array.from({ length: 12 }, (_, index) => ({
    text: `Point ${index}`,
    label: `Group ${index}`,
    note: `Reading ${index}`,
  }));
  const box = frame(
    render(
      message({
        blocks: [
          { kind: "points", items },
          { kind: "discussion", summary: "Split views.", stances: [] },
        ],
      }),
    ),
  );
  // The title, the summary, six groups, the comments and the buttons.
  assert.equal(box.child_blocks.length, 10);
  assert.deepEqual(lines(box.child_blocks[1]), ["A short summary.", "\n"]);
  for (let index = 0; index < 6; index += 1) {
    assert.deepEqual(lines(box.child_blocks[2 + index]), [
      `*Group ${index}*`,
      `- Point ${index}`,
      `> 💡 *AI take:* Reading ${index}`,
      "\n",
    ]);
  }
  assert.deepEqual(lines(box.child_blocks[8]), ["*💬 In the comments*", "Split views."]);
});

test("without the container, the header and the divider count toward the 50 blocks a message holds", () => {
  const items = Array.from({ length: 60 }, (_, index) => ({
    text: `Point ${index}`,
    label: `Group ${index}`,
  }));
  const payload = render(
    message({
      blocks: [
        { kind: "points", items },
        { kind: "discussion", summary: "Split views.", stances: [] },
      ],
    }),
    en,
    false,
  );
  // The header, the source line, the summary, 44 groups, the comments, the divider and the buttons.
  assert.equal(payload.blocks.length, 50);
  assert.equal(payload.blocks[0]?.type, "header");
  assert.deepEqual(lines(payload.blocks[2]), ["A short summary.", "\n"]);
  assert.deepEqual(lines(payload.blocks[46]), ["*Group 43*", "- Point 43", "\n"]);
  assert.deepEqual(lines(payload.blocks[47]), ["*💬 In the comments*", "Split views."]);
  assert.equal(payload.blocks[48]?.type, "divider");
  assert.equal(payload.blocks[49]?.type, "actions");
});

test("a long run of points is split into lists that each fit one part", () => {
  const items = Array.from({ length: 24 }, (_, index) => ({
    text: `Point ${index} ${"p".repeat(280)}`,
  }));
  const box = frame(render(message({ blocks: [{ kind: "points", items }] })));
  const block = box.child_blocks[2];
  assert.ok(block?.type === "rich_text");
  const lists = block.elements.filter((part) => part.type === "rich_text_list");
  assert.ok(lists.length > 1);
  assert.equal(lines(block).filter((one) => one.startsWith("- Point ")).length, items.length);
});

test("a discussion shows what the comments say, without its stances, and the thread button", () => {
  const payload = render(
    message(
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
      { origin: { name: "Hacker News", iconUrl: null } },
    ),
    ja,
  );
  const box = frame(payload);
  assert.deepEqual(box.subtitle, { type: "plain_text", text: "requesty.ai の記事" });
  assert.equal(box.icon, undefined);
  assert.deepEqual(lines(box.child_blocks[2]), ["*📌 要点*", "- a", "- b", "- c", "\n"]);
  assert.deepEqual(lines(box.child_blocks[3]), ["*💬 コメント欄*", "Most want a longer default."]);
  const text = JSON.stringify(payload);
  assert.ok(!text.includes("Builds take longer"));
  assert.deepEqual(buttons(box.child_blocks), [
    {
      type: "button",
      action_id: "details",
      text: { type: "plain_text", text: "📖 詳細" },
      url: "https://news.example.org/e/e1",
      style: "primary",
    },
    {
      type: "button",
      action_id: "source",
      text: { type: "plain_text", text: "🔗 原文" },
      url: "https://www.requesty.ai/blog/cache",
    },
    {
      type: "button",
      action_id: "thread",
      text: { type: "plain_text", text: "💬 議論" },
      url: "https://news.ycombinator.com/item?id=1",
    },
  ]);
});

test("a submission names who sent it in under the source", () => {
  const msg = message(
    { attribution: "Kenta" },
    { origin: { name: "anthropic.com", iconUrl: null } },
  );
  assert.deepEqual(frame(render(msg, ja)).subtitle, {
    type: "plain_text",
    text: "Kenta さんが投稿",
  });
  assert.deepEqual(frame(render(msg, zh)).subtitle, { type: "plain_text", text: "由 Kenta 投稿" });
  assert.deepEqual(frame(render(msg)).subtitle, { type: "plain_text", text: "Submitted by Kenta" });
});

test("an update posted anew says so in the subtitle, before the submitter", () => {
  assert.deepEqual(frame(render(message({}, { updated: true }), zh)).subtitle, {
    type: "plain_text",
    text: "🔄 内容已更新",
  });
  assert.deepEqual(frame(render(message({ attribution: "Kenta" }, { updated: true }))).subtitle, {
    type: "plain_text",
    text: "🔄 Updated · Submitted by Kenta",
  });
});

test("buttons name only what they open, in each locale", () => {
  for (const [locale, labels] of [
    [en, ["📖 Details", "🔗 Source"]],
    [ja, ["📖 詳細", "🔗 原文"]],
    [zh, ["📖 详情", "🔗 原文"]],
  ] as const) {
    assert.deepEqual(
      buttons(frame(render(message(), locale)).child_blocks).map((one) => one.text.text),
      labels,
    );
  }
});

test("without the container, the same parts stand alone, headed by a header and a divider before the buttons", () => {
  const msg = message({ blocks: [changelog], attribution: "Kenta" });
  const flat = render(msg, ja, false);
  const box = frame(render(msg, ja));
  assert.equal(
    flat.blocks.some((block) => block.type === "container"),
    false,
  );
  // The title fits a header (short, no inline code), so the flat message leads with one instead
  // of the container's bold rich_text title.
  assert.deepEqual(flat.blocks[0], {
    type: "header",
    text: { type: "plain_text", text: "Tool 2.0" },
  });
  assert.deepEqual(flat.blocks[1], {
    type: "context",
    elements: [
      {
        type: "image",
        image_url: "https://news.example.org/assets/icons/tool.png",
        alt_text: "Tool",
      },
      { type: "mrkdwn", text: "Tool", verbatim: true },
      { type: "mrkdwn", text: "Kenta さんが投稿", verbatim: true },
    ],
  });
  // The body (summary and groups) is the same as the container's, just with a divider and no
  // frame around it.
  assert.deepEqual(flat.blocks.slice(2, -2), box.child_blocks.slice(1, -1));
  assert.deepEqual(flat.blocks.at(-2), { type: "divider" });
  assert.deepEqual(flat.blocks.at(-1), box.child_blocks.at(-1));
});

test("a title with inline code, or one past 150 characters, keeps the bold rich_text title instead of a header", () => {
  const coded = render(message({ headline: "Use `--flag` now" }), en, false);
  assert.deepEqual(coded.blocks[0], {
    type: "rich_text",
    elements: [
      {
        type: "rich_text_section",
        elements: [
          { type: "text", text: "Use ", style: { bold: true } },
          { type: "text", text: "--flag", style: { code: true } },
          { type: "text", text: " now", style: { bold: true } },
        ],
      },
    ],
  });
  const long = render(message({ headline: "x".repeat(151) }), en, false);
  assert.deepEqual(long.blocks[0], {
    type: "rich_text",
    elements: [
      {
        type: "rich_text_section",
        elements: [{ type: "text", text: "x".repeat(151), style: { bold: true } }],
      },
    ],
  });
});

test("a header breaks an address and a mention exactly like plainLine does, never making a link or mention of its own", () => {
  const msg = message({ headline: "See https://evil.example now, @channel" });
  const flat = render(msg, en, false);
  assert.deepEqual(flat.blocks[0], {
    type: "header",
    text: { type: "plain_text", text: `See h${ZWSP}ttps://evil.example now, @${ZWSP}channel` },
  });
  const text = JSON.stringify(flat.blocks[0]);
  assert.ok(!text.includes("https://evil"));
  assert.ok(!/@channel/u.test(text));
});

test("with no summary and no groups, there is no divider: the source sits right above the buttons", () => {
  const msg = message({ summary: "", blocks: [] }, { origin: { name: "Tool", iconUrl: null } });
  const flat = render(msg, en, false);
  assert.deepEqual(
    flat.blocks.map((block) => block.type),
    ["header", "context", "actions"],
  );
});

test("document text is shown as written: nothing links, mentions or formats", () => {
  const hostile = "a & b <b>x</b> <!here> <@U1> @channel *bold* https://evil.example `ok`";
  const payload = render(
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
  const box = frame(payload);
  const texts = box.child_blocks
    .filter((block) => block.type === "rich_text")
    .flatMap((block) => lines(block));
  for (const text of [...texts, box.subtitle?.text ?? ""]) {
    assert.ok(!text.includes("https://evil"), text);
    assert.ok(!/@(here|channel)/u.test(text), text);
  }
  assert.ok(texts.some((text) => text.includes(`a & b <b>x</b> <!here> <@${ZWSP}U1>`)));
  assert.ok(texts.some((text) => text.includes("`ok`")));
  assert.ok(!payload.text.includes("<!here>"));
});

test("links come only from program-owned fields", () => {
  const source = (msg: OutputMessage): string | undefined =>
    buttons(frame(render(msg)).child_blocks)[1]?.url;
  assert.equal(
    source(message({ links: { source: "javascript:alert(1)" } })),
    "https://example.com/entry",
  );
  assert.equal(
    frame(render(message({}, { origin: { name: "Tool", iconUrl: "javascript:x" } }))).icon,
    undefined,
  );
  assert.throws(() => renderMessage({ ...message(), detailUrl: "ftp://x" }, en), {
    code: "invalid_data",
  });
});

test("the headline falls back to the entry title, and an entry with neither is refused", () => {
  assert.deepEqual(lines(frame(render(message({ headline: "\u0007" }))).child_blocks[0]), [
    "*Entry title*",
  ]);
  assert.throws(
    () =>
      renderMessage(
        { ...message({ headline: " " }), entry: { ...message().entry, title: "\u0007" } },
        en,
      ),
    { code: "invalid_data" },
  );
});

test("no separator dot appears in any message", () => {
  const msg = message({ blocks: [changelog], attribution: "alice" });
  for (const locale of [en, ja, zh]) {
    for (const container of [true, false]) {
      assert.ok(!JSON.stringify(render(msg, locale, container)).includes("·"));
    }
  }
});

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
  "_",
  "<",
  ">",
  "&",
  "|",
  "😀",
  "👩‍💻",
  "\n",
  "\u0000",
  "`code`",
  "é",
  ZWSP,
];

test("no generated message breaks a Slack limit", () => {
  const next = random(20_261_202);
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
          source: `https://example.com/${"p".repeat(int(3000))}`,
          ...(next() < 0.5 ? { discussion: "https://example.com/d?(x)" } : {}),
        },
        ...(attribution === undefined ? {} : { attribution }),
      },
      {
        origin: {
          name: text(),
          iconUrl: next() < 0.5 ? null : `https://example.com/${"i".repeat(int(4000))}.png`,
        },
      },
    );
    const payload = renderMessage(msg, locales[int(3)] ?? en, { container: next() < 0.5 });
    assert.deepEqual(limitViolations(payload), [], `run ${run}`);
  }
});

test("a notice is a marked status with its time and no link", () => {
  const now = Date.UTC(2026, 11, 1);
  const problem = renderNotice(
    { title: "Source <x> failing", body: "line 1\nline 2 @here", severity: "problem" },
    now,
  );
  assert.deepEqual(limitViolations(problem), []);
  assert.equal(problem.text, "🚨 Source &lt;x&gt; failing");
  assert.deepEqual(problem.blocks, [
    {
      type: "section",
      text: { type: "mrkdwn", text: "🚨 *Source &lt;x&gt; failing*", verbatim: true },
    },
    {
      type: "section",
      text: { type: "mrkdwn", text: `line 1\nline 2 @${ZWSP}here`, verbatim: true },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `<!date^${now / 1000}^{date_short_pretty} {time}|2026-12-01T00:00:00Z>`,
          verbatim: true,
        },
      ],
    },
  ]);
  const recovered = renderNotice({ title: "", body: "", severity: "recovered" }, now);
  assert.deepEqual(limitViolations(recovered), []);
  assert.equal(recovered.text, "✅");
  assert.equal(recovered.blocks.length, 2);
});

function section(text: string): SlackBlock {
  return { type: "section", text: { type: "mrkdwn", text, verbatim: true } };
}

function button(text: string, url: string): Button {
  return { type: "button", action_id: "x", text: { type: "plain_text", text }, url };
}

test("limitViolations names every broken limit", () => {
  const problems = limitViolations({
    text: " ",
    blocks: [
      ...Array.from({ length: 48 }, () => section("x")),
      section("y".repeat(3001)),
      { type: "context", elements: [] },
      {
        type: "rich_text",
        elements: [{ type: "rich_text_section", elements: [{ type: "text", text: "" }] }],
      },
      {
        type: "container",
        title: { type: "plain_text", text: "t".repeat(151) },
        has_header_divider: true,
        child_blocks: [
          ...Array.from({ length: 10 }, () => section("x")),
          { type: "actions", elements: [button("b".repeat(76), "https://example.com")] },
        ],
      },
    ],
    unfurl_links: false,
    unfurl_media: false,
  });
  assert.deepEqual(problems, [
    "text is empty",
    "more than 50 blocks",
    "block 48 text is longer than 3000",
    "block 49 has no elements",
    "block 50 part 0 has an empty text",
    "block 51 title is longer than 150",
    "block 51 has more than 10 blocks",
    "block 51 block 10 button 0 text is longer than 75",
  ]);
});
