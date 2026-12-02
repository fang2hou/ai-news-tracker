import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { fakeFetch } from "@tracker/engine/testing";
import type { CannedResponse } from "@tracker/engine/testing";
import { AppError, isAppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { TOP_STORIES_URL, commentTree, discussionUrl, itemUrl, story, topStories } from "./api.ts";
import type { Story } from "./api.ts";

const fixture = (name: string): Json =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/api/${name}.json`, import.meta.url), "utf8"),
  ) as Json;

async function rejects(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error) => isAppError(error) && error.code === code);
}

function comment(
  id: number,
  parent: number,
  kids: number[],
  text = `comment ${id}`,
): CannedResponse {
  return { json: { by: "someone", id, kids, parent, text, time: 1_796_085_000, type: "comment" } };
}

test("the front page list parses as ranked ids", async () => {
  const fetch = fakeFetch({ [TOP_STORIES_URL]: { json: fixture("topstories") } });
  const ids = await topStories(fetch);
  assert.equal(ids.length, 10);
  assert.equal(ids[0], 50707834);
  assert.deepEqual(fetch.calls[0]?.init?.headers, { accept: "application/json" });
});

test("an error status, a body that is not JSON, or a wrong shape fails the list with its kind", async () => {
  const cases: [CannedResponse, string][] = [
    [{ status: 429 }, "rate_limited"],
    [{ status: 503 }, "upstream_unavailable"],
    [{ status: 404 }, "upstream_rejected"],
    [{ body: "<html>" }, "invalid_response"],
    [{ json: [1, "2"] }, "invalid_response"],
  ];
  for (const [response, code] of cases) {
    await rejects(topStories(fakeFetch({ [TOP_STORIES_URL]: response })), code);
  }
});

test("a link story and a text post parse; a text post's HTML becomes plain text", async () => {
  const fetch = fakeFetch({
    [itemUrl(50707834)]: { json: fixture("story") },
    [itemUrl(50708743)]: { json: fixture("text-post") },
  });
  assert.deepEqual(await story(fetch, 50707834), {
    id: 50707834,
    title: "An initial assessment of a new lattice cryptography result",
    url: "https://research.example.org/statements/1/",
    text: null,
    points: 649,
    comments: 324,
    publishedAt: 1_796_079_332_000,
    kids: [50709120, 50708983, 50711345],
  });
  const post = await story(fetch, 50708743);
  assert.equal(post?.url, null);
  assert.equal(
    post?.text,
    "Does anybody know of a community for local AI hardware?\n\nI'm considering a box that can run local models & I'd like to know what that price range buys.\n\nSee https://example.com/bench",
  );
  assert.equal(discussionUrl(50708743), "https://news.ycombinator.com/item?id=50708743");
});

test("a job, a dead or deleted story, and a missing item are not stories", async () => {
  const fetch = fakeFetch({
    [itemUrl(50705136)]: { json: fixture("job") },
    [itemUrl(50712416)]: { json: fixture("story-dead") },
    [itemUrl(50712143)]: { json: fixture("story-deleted") },
    [itemUrl(99)]: { json: null },
  });
  for (const id of [50705136, 50712416, 50712143, 99]) assert.equal(await story(fetch, id), null);
});

test("an item that answers for another id, or a live item with no type, is invalid", async () => {
  await rejects(
    story(fakeFetch({ [itemUrl(41)]: { json: { id: 40, type: "story" } } }), 41),
    "invalid_response",
  );
  await rejects(story(fakeFetch({ [itemUrl(41)]: { json: { id: 41 } } }), 41), "invalid_response");
  await rejects(
    story(fakeFetch({ [itemUrl(41)]: { json: { id: 41, type: "story", time: 1 } } }), 41),
    "invalid_response",
  );
  await rejects(
    story(
      fakeFetch({ [itemUrl(41)]: { json: { id: 41, type: "story", title: "Far", time: 1e13 } } }),
      41,
    ),
    "invalid_response",
  );
});

const root: Story = {
  id: 41,
  title: "Root",
  url: null,
  text: null,
  points: 10,
  comments: 6,
  publishedAt: 0,
  kids: [42, 43],
};

test("the comment tree keeps display order, follows a deleted comment's replies, and stops two levels down", async () => {
  const fetch = fakeFetch({
    [itemUrl(42)]: {
      json: { deleted: true, id: 42, kids: [44], parent: 41, time: 1, type: "comment" },
    },
    [itemUrl(43)]: comment(43, 41, [43]),
    [itemUrl(44)]: comment(44, 42, [45, 45]),
    [itemUrl(45)]: comment(45, 44, [46], "x".repeat(801)),
  });
  const tree = await commentTree(fetch, root, { requests: 60, concurrency: 2 });
  assert.deepEqual(
    tree.map(({ id, parentId, depth }) => [id, parentId, depth]),
    [
      [44, 42, 1],
      [45, 44, 2],
      [43, 41, 0],
    ],
  );
  assert.equal(tree[1]?.text, "x".repeat(800));
  assert.deepEqual(
    fetch.calls.map((call) => call.url),
    [42, 43, 44, 45].map(itemUrl),
  );
});

test("the comment tree parses recorded comments: HTML to text, dead and deleted ones left out", async () => {
  const fetch = fakeFetch({
    [itemUrl(50709120)]: { json: fixture("comment") },
    [itemUrl(50708983)]: { json: fixture("comment-deleted") },
    [itemUrl(50711345)]: { json: fixture("comment-dead") },
    [itemUrl(50709463)]: { json: null },
    [itemUrl(50710727)]: { json: null },
    [itemUrl(50712272)]: { json: null },
  });
  const tree = await commentTree(
    fetch,
    { ...root, id: 50707834, kids: [50709120, 50708983, 50711345] },
    {
      requests: 60,
      concurrency: 6,
    },
  );
  assert.equal(tree.length, 1);
  assert.equal(
    tree[0]?.text,
    'So it\'s an algorithm for quantum computers that breaks a much bigger version of some preferred schemes. As far as "breaks" goes:\n\n  key size: 2^40\n  rounds: 12',
  );
});

test("the comment tree spends at most its request budget", async () => {
  const kids = Array.from({ length: 50 }, (_, index) => 100 + index);
  const responses: Record<string, CannedResponse> = {};
  for (const id of kids) responses[itemUrl(id)] = comment(id, 41, [1000 + id]);
  const fetch = fakeFetch(responses);
  const tree = await commentTree(fetch, { ...root, kids }, { requests: 10, concurrency: 4 });
  assert.equal(fetch.calls.length, 10);
  assert.equal(tree.length, 10);
});

test("a comment that cannot be read for good is skipped; a retryable failure fails the walk", async () => {
  const skipped = fakeFetch({
    [itemUrl(42)]: { status: 404 },
    [itemUrl(43)]: comment(43, 41, []),
  });
  const tree = await commentTree(skipped, root, { requests: 60, concurrency: 6 });
  assert.deepEqual(
    tree.map((one) => one.id),
    [43],
  );
  const failing = fakeFetch({
    [itemUrl(42)]: new AppError("upstream_unavailable", "down"),
    [itemUrl(43)]: comment(43, 41, []),
  });
  await rejects(
    commentTree(failing, root, { requests: 60, concurrency: 6 }),
    "upstream_unavailable",
  );
});
