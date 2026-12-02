import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { fakeFetch } from "@tracker/engine/testing";
import type { CannedResponse } from "@tracker/engine/testing";
import { isAppError } from "@tracker/kernel";
import type { Json } from "@tracker/kernel";

import { PAGE_SIZE, bulkStories, byIdUrl, frontPageUrl, scanUrl } from "./bulk.ts";

const fixture = (name: string): Json =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/algolia/${name}.json`, import.meta.url), "utf8"),
  ) as Json;

test("the recorded front page, by-id and scan responses parse into stories with their update times", async () => {
  const front = await bulkStories(
    fakeFetch({ [frontPageUrl()]: { json: fixture("front-page") } }),
    frontPageUrl(),
  );
  assert.equal(front.size, 30);
  const first = front.get(50_712_416);
  assert.deepEqual(first, {
    id: 50_712_416,
    title: "Recorded story 50712416",
    url: "https://example.com/recorded/50712416",
    text: null,
    points: first?.points,
    comments: first?.comments,
    publishedAt: 1_796_115_107_000,
    kids: [],
    updatedAt: first?.updatedAt,
  });
  assert.ok((first?.points ?? 0) > 0 && Number.isInteger(first?.updatedAt));
  const ids = [50_701_252, 50_704_546];
  const byId = await bulkStories(
    fakeFetch({ [byIdUrl(ids)]: { json: fixture("by-id") } }),
    byIdUrl(ids),
  );
  assert.equal(byId.size, 25);
  const floors = { minPoints: 40, minComments: 10, postedSince: 1_796_082_134_000 };
  const scan = await bulkStories(
    fakeFetch({ [scanUrl(floors)]: { json: fixture("scan") } }),
    scanUrl(floors),
  );
  assert.equal(scan.size, 14);
  for (const story of scan.values()) {
    assert.ok(story.points >= 40 && story.comments >= 10);
    assert.ok(story.publishedAt >= floors.postedSince);
  }
});

test("the request addresses ask for trimmed fields, ids by tag, and inclusive floors", () => {
  const trim =
    "attributesToRetrieve=title,url,points,num_comments,created_at_i,updated_at&attributesToHighlight=%5B%5D";
  assert.equal(
    frontPageUrl(),
    `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=${PAGE_SIZE}&${trim}`,
  );
  assert.equal(
    byIdUrl([3, 1]),
    `https://hn.algolia.com/api/v1/search?tags=story,(story_3,story_1)&hitsPerPage=100&${trim}`,
  );
  const url = new URL(scanUrl({ minPoints: 40, minComments: 10, postedSince: 1_796_082_134_999 }));
  assert.equal(url.pathname, "/api/v1/search_by_date");
  assert.equal(url.searchParams.get("tags"), "story");
  assert.equal(
    url.searchParams.get("numericFilters"),
    "points>=40,num_comments>=10,created_at_i>=1796082134",
  );
});

test("a hit that does not parse is left out; a failed request or a body that is not the envelope rejects", async () => {
  const url = frontPageUrl();
  const good = {
    objectID: "7",
    title: "Seven",
    url: null,
    points: null,
    num_comments: 3,
    created_at_i: 1_796_000_000,
    updated_at: "2026-12-01T11:38:44Z",
  };
  const stories = await bulkStories(
    fakeFetch({
      [url]: {
        json: {
          hits: [
            good,
            { ...good, objectID: "x8" },
            { ...good, objectID: "9", title: "" },
            { ...good, objectID: "10", updated_at: "yesterday" },
            { ...good, objectID: "11", url: "javascript:alert(1)" },
            { ...good, objectID: "12", created_at_i: 1e13 },
            { ...good, objectID: "13", updated_at: "1969-12-31T23:59:59Z" },
            { ...good, objectID: "9007199254740993" },
          ],
        },
      },
    }),
    url,
  );
  assert.deepEqual([...stories.keys()], [7, 11]);
  assert.equal(stories.get(7)?.points, 0);
  assert.equal(stories.get(7)?.url, null);
  assert.equal(stories.get(11)?.url, null);
  assert.equal(stories.get(7)?.updatedAt, Date.UTC(2026, 11, 1, 11, 38, 44));
  const cases: [CannedResponse, string][] = [
    [{ status: 429 }, "rate_limited"],
    [{ status: 502 }, "upstream_unavailable"],
    [{ status: 400 }, "upstream_rejected"],
    [{ body: "<html>" }, "invalid_response"],
    [{ json: { message: "busy" } }, "invalid_response"],
  ];
  for (const [response, code] of cases) {
    await assert.rejects(
      bulkStories(fakeFetch({ [url]: response }), url),
      (error) => isAppError(error) && error.code === code,
    );
  }
});
