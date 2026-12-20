import assert from "node:assert/strict";
import { test } from "node:test";

import type { IssueMessage } from "@tracker/engine";
import { pack } from "@tracker/locale";

import { renderIssue } from "./issue.ts";
import { DISCORD_LIMITS, limitViolations } from "./limits.ts";

const ENTRY = `https://news.example.org/e/${"a".repeat(64)}`;

function issue(overrides: Partial<IssueMessage> = {}): IssueMessage {
  return {
    digest: { id: "daily", title: "日报" },
    window: {
      key: "2026-12-17",
      windowStart: Date.parse("2026-12-15T22:30:00Z"),
      windowEnd: Date.parse("2026-12-16T22:30:00Z"),
    },
    timeZone: "Asia/Tokyo",
    lede: null,
    sections: [
      {
        heading: "编码代理",
        paragraphs: [
          {
            text: "Claude Code 2.1 把 `auto` 设为默认，Codex 同日跟进。",
            links: [
              { label: "Claude Code 2.1", url: ENTRY },
              { label: "Codex [desktop]", url: `${ENTRY}?x=(1)` },
            ],
          },
        ],
      },
      {
        heading: "模型",
        paragraphs: [{ text: "GLM 5.3 发布。", links: [] }],
      },
    ],
    url: "https://news.example.org/d/daily/2026-12-17",
    ...overrides,
  };
}

test("an issue is one embed: title with the date, then sections and entry links, no headline", () => {
  const payload = renderIssue(issue(), pack("zh-CN"));
  assert.deepEqual(limitViolations(payload), []);
  const [embed] = payload.embeds;
  assert.equal(embed.title, "日报 · 12月17日 周四");
  assert.equal(embed.url, "https://news.example.org/d/daily/2026-12-17");
  assert.ok(!(embed.description ?? "").includes("默认开启"));
  assert.equal(
    embed.description,
    [
      "**编码代理**",
      "Claude Code 2.1 把 `auto` 设为默认，Codex 同日跟进。",
      `↳ [Claude Code 2.1](${ENTRY}) · [Codex \\[desktop\\]](${ENTRY}?x=%281%29)`,
      "",
      "**模型**",
      "GLM 5.3 发布。",
    ].join("\n"),
  );
  assert.deepEqual(payload.components?.[0]?.components[0], {
    type: 2,
    style: 5,
    label: "在网站上阅读",
    url: "https://news.example.org/d/daily/2026-12-17",
    emoji: { name: "📰" },
  });
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
});

test("prose cannot link, mention or break the markup", () => {
  const payload = renderIssue(
    issue({
      lede: "@everyone **bold** https://evil.example",
      sections: [
        { heading: "# Head", paragraphs: [{ text: "[x](https://evil.example)", links: [] }] },
      ],
    }),
    pack("en"),
  );
  const description = payload.embeds[0].description ?? "";
  assert.ok(!description.includes("@everyone"));
  assert.ok(!description.includes("https://evil"));
  assert.ok(description.includes("\\[x\\]"));
});

test("a link that is not http(s) is left out", () => {
  const payload = renderIssue(
    issue({
      sections: [
        {
          heading: "H",
          paragraphs: [{ text: "T.", links: [{ label: "L", url: "javascript:x" }] }],
        },
      ],
    }),
    pack("en"),
  );
  assert.equal(payload.embeds[0].description, "**H**\nT.");
});

test("an issue too long for one embed drops whole sections from the end", () => {
  const long = "长".repeat(1500);
  const payload = renderIssue(
    issue({
      sections: [1, 2, 3, 4].map((n) => ({
        heading: `第${n}节`,
        paragraphs: [{ text: long, links: [] }],
      })),
    }),
    pack("zh-CN"),
  );
  assert.deepEqual(limitViolations(payload), []);
  const description = payload.embeds[0].description ?? "";
  assert.ok(description.includes("第2节"));
  assert.ok(!description.includes("第3节"));
  assert.ok(description.length <= DISCORD_LIMITS.description);
});

test("a lede too long for the message is left out whole, never cut", () => {
  const payload = renderIssue(issue({ lede: "导".repeat(5000) }), pack("zh-CN"));
  assert.deepEqual(limitViolations(payload), []);
  const description = payload.embeds[0].description ?? "";
  assert.ok(!description.includes("导"));
  assert.ok(description.startsWith("**编码代理**"));
});

// One section whose paragraph cites `count` entries, each link about 150 characters long.
function cited(text: string, count: number): IssueMessage {
  const links = Array.from({ length: count }, (_, n) => ({
    label: `条目 ${String(n + 1)} 的标题写得相当长，一直写到四十八个字符的上限附近为止`,
    url: `https://news.example.org/e/${String(n).padStart(64, "0")}`,
  }));
  return issue({ sections: [{ heading: "编码代理", paragraphs: [{ text, links }] }] });
}

test("a first section too long with all its links goes whole with fewer of them", () => {
  const text = `${"段".repeat(1090)}。`;
  const payload = renderIssue(cited(text, 25), pack("zh-CN"));
  assert.deepEqual(limitViolations(payload), []);
  const description = payload.embeds[0].description ?? "";
  assert.ok(description.startsWith(`**编码代理**\n${text}\n↳ [条目 1 的标题`));
  const shown = description.match(/\]\(https:/gu)?.length ?? 0;
  assert.ok(shown > 0 && shown < 25, String(shown));
  assert.ok(description.endsWith(`${String(shown - 1).padStart(64, "0")})`));
  assert.ok(!description.includes("…"));
});

test("a paragraph too long for the message leaves only the title and the button", () => {
  const payload = renderIssue(cited("*".repeat(2100), 3), pack("zh-CN"));
  assert.deepEqual(limitViolations(payload), []);
  const [embed] = payload.embeds;
  assert.equal(embed.description, undefined);
  assert.equal(embed.title, "日报 · 12月17日 周四");
  assert.equal(embed.url, "https://news.example.org/d/daily/2026-12-17");
  assert.equal(payload.components?.[0]?.components[0]?.url, embed.url);
});
