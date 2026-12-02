import type { GuardedFetch } from "@tracker/engine";
import { AppError, publicLink } from "@tracker/kernel";
import { z } from "zod";

import { postedAt } from "./api.ts";
import type { Story } from "./api.ts";

// The Algolia Hacker News search API: many stories, with their points and comments, in one
// request. Its numbers trail the official API's by a few minutes.
const API = "https://hn.algolia.com/api/v1";
// The API's largest page, and so the most stories one request returns.
export const PAGE_SIZE = 100;
const TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 1024 * 1024;
const FIELDS = "title,url,points,num_comments,created_at_i,updated_at";
// Only these fields, and no highlighting: a quarter of the default response.
const TRIM = `attributesToRetrieve=${FIELDS}&attributesToHighlight=%5B%5D`;

/** A story as the bulk API gives it, with the time its numbers were last updated. */
export interface BulkStory extends Story {
  readonly updatedAt: number;
}

/** The stories on the front page, in no particular order. */
export function frontPageUrl(): string {
  return `${API}/search?tags=front_page&hitsPerPage=${PAGE_SIZE}&${TRIM}`;
}

/** Up to `PAGE_SIZE` stories by id, in no particular order. */
export function byIdUrl(ids: readonly number[]): string {
  const tags = ids.map((id) => `story_${id}`).join(",");
  return `${API}/search?tags=story,(${tags})&hitsPerPage=${PAGE_SIZE}&${TRIM}`;
}

export interface ScanFloors {
  readonly minPoints: number;
  readonly minComments: number;
  // Epoch milliseconds: the oldest a story may be posted.
  readonly postedSince: number;
}

/** The newest stories with at least `minPoints` points and `minComments` comments. */
export function scanUrl(floors: ScanFloors): string {
  // `>=` is inclusive on this API: checked on each of the three fields against a story whose
  // numbers no longer change.
  const filters = [
    `points>=${floors.minPoints}`,
    `num_comments>=${floors.minComments}`,
    `created_at_i>=${Math.floor(floors.postedSince / 1000)}`,
  ].join(",");
  return `${API}/search_by_date?tags=story&numericFilters=${encodeURIComponent(filters)}&hitsPerPage=${PAGE_SIZE}&${TRIM}`;
}

const envelopeSchema = z.object({ hits: z.array(z.unknown()) });
const hitSchema = z.object({
  objectID: z
    .string()
    .regex(/^[1-9]\d{0,15}$/u)
    .refine((id) => Number.isSafeInteger(Number(id))),
  title: z.string().trim().min(1),
  url: z.string().nullish(),
  points: z.int().nonnegative().nullish(),
  num_comments: z.int().nonnegative().nullish(),
  created_at_i: postedAt,
  updated_at: z.iso.datetime({ offset: true }),
});

function toStory(hit: z.infer<typeof hitSchema>): BulkStory {
  const url = hit.url === undefined || hit.url === null || hit.url === "" ? null : hit.url;
  return {
    id: Number(hit.objectID),
    title: hit.title,
    url: url === null ? null : publicLink(url),
    text: null,
    points: hit.points ?? 0,
    comments: hit.num_comments ?? 0,
    publishedAt: hit.created_at_i * 1000,
    kids: [],
    updatedAt: Date.parse(hit.updated_at),
  };
}

/**
 * The stories one bulk request returns, by id. A hit that does not parse is left out, as if the
 * API had not returned it. Rejects when the request fails, times out or its body is not the
 * API's envelope.
 */
export async function bulkStories(
  fetch: GuardedFetch,
  url: string,
): Promise<Map<number, BulkStory>> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    timeoutMs: TIMEOUT_MS,
    maxBytes: MAX_JSON_BYTES,
  });
  if (!response.ok) {
    const details = { status: response.status, url };
    throw new AppError(
      response.status === 429
        ? "rate_limited"
        : response.status >= 500
          ? "upstream_unavailable"
          : "upstream_rejected",
      `The Hacker News search API answered ${response.status}`,
      { details },
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(await response.text()) as unknown;
  } catch (cause) {
    throw new AppError(
      "invalid_response",
      "The Hacker News search API sent a body that is not JSON",
      {
        cause,
        details: { url },
      },
    );
  }
  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) {
    throw new AppError("invalid_response", "The Hacker News search API sent an invalid envelope", {
      details: { url },
    });
  }
  const stories = new Map<number, BulkStory>();
  for (const raw of envelope.data.hits) {
    const hit = hitSchema.safeParse(raw);
    if (!hit.success) continue;
    const story = toStory(hit.data);
    // A sample is stamped with this time, and the state holds no time before 1970.
    if (Number.isFinite(story.updatedAt) && story.updatedAt >= 0) stories.set(story.id, story);
  }
  return stories;
}
