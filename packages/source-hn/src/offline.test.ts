import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineHackerNews, offlineScreen, offlineStory, storyPageUrl } from "./offline.ts";
import { deepPrompt, deepSchema, relevancePrompt, relevanceSchema } from "./prompt.ts";

const story = JSON.parse(
  deepPrompt({
    title: "A new build tool",
    hackerNews: { level: "H1", points: 120, comments: 30 },
    url: "https://example.com/a",
    piece: { title: "A new build tool", text: "It builds things quickly." },
    comments: [{ depth: 0, text: "It halved our build times." }],
    prior: null,
  }),
) as unknown;

test("the offline screen calls every story core, on fast prompts only", () => {
  const prompt = JSON.parse(
    relevancePrompt([
      { id: 1, title: "One", url: null },
      { id: 2, title: "Two", url: "https://example.com/2" },
    ]),
  ) as unknown;
  const screen = offlineScreen("fast", prompt);
  assert.deepEqual(screen?.ids, ["1", "2"]);
  relevanceSchema.parse(screen?.answer);
  assert.equal(offlineScreen("deep", prompt), null);
  assert.equal(offlineScreen("fast", story), null);
});

function read(locale: "zh-CN" | "ja" | "en") {
  const offline = offlineStory(story, locale);
  assert.equal(offline?.title, "A new build tool");
  return deepSchema.parse(offline?.answer);
}

test("the offline story answer fits the response schema and writes in the locale", () => {
  const zh = read("zh-CN");
  assert.equal(zh.headline, "离线示例：A new build tool");
  assert.equal(zh.discussion?.summary, "离线示例：讨论摘自帖子下的评论。");
  assert.match(read("ja").headline ?? "", /^オフライン例：/u);
  const en = read("en");
  assert.doesNotMatch(JSON.stringify(en), /\p{Script=Han}/u);
  assert.equal(en.discussion?.stances[0]?.text, "It halved our build times.");
});

test("the offline Hacker News serves the board, items, searches and story pages", async () => {
  let now = Date.UTC(2026, 11, 1);
  const news = offlineHackerNews({ now: () => now }, now);
  const board = (await news
    .answer("https://hacker-news.firebaseio.com/v0/topstories.json")
    ?.json()) as number[];
  assert.equal(board.length, 12);
  const [first = 0] = board;
  const item = (await news
    .answer(`https://hacker-news.firebaseio.com/v0/item/${first}.json`)
    ?.json()) as {
    kids: number[];
  };
  assert.equal(item.kids.length, 2);
  now += 60_000;
  const front = (await news
    .answer("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30")
    ?.json()) as {
    hits: { updated_at: string }[];
  };
  assert.equal(front.hits[0]?.updated_at, new Date(now).toISOString().replace(/\.\d{3}Z$/u, "Z"));
  assert.match((await news.answer(storyPageUrl(first))?.text()) ?? "", /<article>/u);
  assert.equal(news.answer("https://example.org/other"), undefined);
  assert.equal(news.calls.length, 4);
});
