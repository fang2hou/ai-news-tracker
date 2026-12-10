import type { Relevance } from "@tracker/editorial";
import { promptHash } from "@tracker/engine";
import type { PollContext, SourceState } from "@tracker/engine";
import { AppError, isAppError, sha256Hex } from "@tracker/kernel";
import { z } from "zod";

import { discussionUrl, story as readStory, topStories } from "./api.ts";
import type { Story } from "./api.ts";
import { PAGE_SIZE, bulkStories, byIdUrl, frontPageUrl, scanUrl } from "./bulk.ts";
import type { BulkStory } from "./bulk.ts";
import type { HnConfig } from "./config.ts";
import type { Facts } from "./facts.ts";
import { relevanceSchema, relevanceSystem } from "./prompt.ts";
import { entryFacts, raisable, raiseEntry, raiseFacts } from "./raise.ts";
import { judge, selectBatch } from "./relevance.ts";
import type { Candidate, Verdict } from "./relevance.ts";
import {
  activityFactor,
  heatLevel,
  heatOf,
  relevanceWeight,
  sampledFeatures,
  scaleByActivity,
  scoreStory,
} from "./scoring.ts";
import type { ProductRelease, Sampled, Sample, Score, Scoring } from "./scoring.ts";
import {
  BOARD_KEY,
  META,
  PUBLISHED,
  TRACK,
  URLS,
  getRow,
  extendLine,
  isRecentOffBoard,
  keepSamples,
  lastHeat,
  latestReading,
  pulseOf,
  publishedRowSchema,
  readRow,
  storyKey,
  toSamples,
  toTuple,
  trackRowSchema,
  urlRowSchema,
} from "./state.ts";
import type { Board, LinePoint, PublishedRow, Row, StoredVerdict, TrackRow } from "./state.ts";
import { canonicalUrl } from "./text.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
// The title screen must answer this long before the deadline, so the rows it informs are
// written in time.
const WRITE_RESERVE_MS = 30_000;
const MAX_ROWS = 1000;

type Ctx = PollContext<Facts>;

// A story this poll read: where it ranks, how it was found, and the time its numbers are from.
interface Seen {
  readonly story: Story;
  readonly rank: number | null;
  // Found by the product-release scan, neither on the board nor followed.
  readonly probe: boolean;
  readonly at: number;
}

type Watched =
  | { readonly kind: "track"; readonly row: Row<TrackRow> | null }
  | { readonly kind: "published"; readonly row: Row<PublishedRow> };

interface Observed extends Seen {
  readonly watched: Watched;
  readonly samples: Sample[];
  // Whether this poll added a sample: false when the story's numbers are no newer than its last.
  readonly appended: boolean;
  readonly sampled: Sampled;
}

export interface PollSummary {
  readonly board: number;
  readonly proposed: number;
  readonly revised: number;
  readonly dropped: number;
  readonly cutShort: boolean;
}

interface Reads {
  readonly seen: Seen[];
  // Dead, deleted, missing, or not a story, by the official API.
  readonly gone: Set<number>;
  readonly fallback: number;
  readonly cutShort: boolean;
}

interface BulkReads extends Reads {
  // Stories whose numbers came from the search API.
  readonly hits: number;
  // Stories off the board the by-id request returned.
  readonly followedRead: number;
  // Seconds since the oldest search data used was updated, over every story and over the board.
  readonly oldestAgeSeconds: number | null;
  readonly oldestBoardAgeSeconds: number | null;
  // The stories the scan returned, or null when it did not run or failed.
  readonly scanned: ReadonlySet<number> | null;
}

// The address an entry may carry, as the engine checks it: a public link to an IP address, a
// host without a domain, or a host with an underscore is proposed with its discussion instead.
const entryUrl = z.httpUrl();

function proposalUrl(story: Story): string {
  return story.url !== null && entryUrl.safeParse(story.url).success
    ? story.url
    : discussionUrl(story.id);
}

function expiry(config: HnConfig, at: number): number {
  return at + config.sampleRetentionHours * HOUR_MS;
}

function externalLink(url: string | null): boolean {
  return url !== null && URL.parse(url)?.hostname !== "news.ycombinator.com";
}

async function urlKey(url: string): Promise<string | null> {
  const canonical = canonicalUrl(url);
  return canonical === null ? null : sha256Hex(canonical);
}

// The story that first claimed a page's address, or null when none has.
async function urlOwner(state: SourceState, url: string): Promise<number | null> {
  const key = await urlKey(url);
  if (key === null) return null;
  const row = await getRow(state, URLS, key, urlRowSchema);
  return row?.value.id ?? null;
}

// The first story seen with a page claims its address, so a later submission of the same page
// is recognized as a duplicate.
async function claimUrl(state: SourceState, config: HnConfig, story: Story): Promise<void> {
  const address = story.url === null ? null : await urlKey(story.url);
  if (address === null) return;
  await state.put(
    URLS,
    address,
    { id: story.id },
    { ifVersion: 0, expiresAt: expiry(config, story.publishedAt) },
  );
}

async function listRows<T extends { readonly id: number }>(
  state: SourceState,
  partition: string,
  schema: z.ZodType<T>,
): Promise<Map<number, Row<T>>> {
  const rows = new Map<number, Row<T>>();
  for (const stored of await state.list(partition, { limit: MAX_ROWS })) {
    const row = readRow(schema, stored, `hn ${partition} row`);
    rows.set(row.value.id, row);
  }
  return rows;
}

/**
 * The stories off the board this poll follows, and the tracked rows it stops tracking. A story
 * off the board past `gates.burst.maxAgeHours` is no longer followed, and its tracking row is
 * dropped. Of the rest, published stories and stories that have been on the board are followed,
 * published ones first and then the hottest, up to `followLimit`; a tracked story past the limit
 * is dropped. With the search API off nothing is followed, and only the age rule drops rows.
 */
function followed(
  config: HnConfig,
  board: ReadonlyMap<number, number>,
  tracked: ReadonlyMap<number, Row<TrackRow>>,
  published: ReadonlyMap<number, Row<PublishedRow>>,
  sampledAt: number,
): { follow: number[]; drop: number[] } {
  const maxAgeMs = config.gates.burst.maxAgeHours * HOUR_MS;
  const fresh = (value: { readonly publishedAt: number }) =>
    sampledAt - value.publishedAt <= maxAgeMs && isRecentOffBoard(value.publishedAt, sampledAt);
  const drop: number[] = [];
  const candidates: { id: number; published: boolean; heat: number }[] = [];
  for (const [id, row] of published) {
    if (board.has(id) || !fresh(row.value)) continue;
    candidates.push({ id, published: true, heat: lastHeat(row.value) });
  }
  for (const [id, row] of tracked) {
    if (board.has(id) || published.has(id)) continue;
    if (!fresh(row.value)) drop.push(id);
    else if (!row.value.belowBoard) {
      candidates.push({ id, published: false, heat: lastHeat(row.value) });
    }
  }
  if (config.bulk === false) return { follow: [], drop };
  candidates.sort(
    (a, b) => Number(b.published) - Number(a.published) || b.heat - a.heat || b.id - a.id,
  );
  const follow = candidates.slice(0, config.followLimit);
  for (const one of candidates.slice(config.followLimit)) if (!one.published) drop.push(one.id);
  return { follow: follow.map((one) => one.id), drop };
}

/**
 * Reads the stories from the official API `fetchConcurrency` at a time, stamped with the poll's
 * time, and stops starting reads at the deadline. A story that cannot be read is left out.
 */
async function readOfficial(
  ctx: Ctx,
  config: HnConfig,
  ids: readonly number[],
  ranks: ReadonlyMap<number, number>,
  sampledAt: number,
): Promise<Reads & { failed: number; lastFailure: unknown }> {
  const seen: Seen[] = [];
  const gone = new Set<number>();
  let attempted = 0;
  let failed = 0;
  let lastFailure: unknown;
  for (let offset = 0; offset < ids.length; offset += config.fetchConcurrency) {
    if (ctx.now() >= ctx.deadline) break;
    const wave = ids.slice(offset, offset + config.fetchConcurrency);
    attempted += wave.length;
    const results = await Promise.all(
      wave.map(async (id) => {
        try {
          return { id, story: await readStory(ctx.fetch, id) };
        } catch (error) {
          failed += 1;
          lastFailure = error;
          ctx.log.debug("hn.story_unreadable", {
            id,
            code: isAppError(error) ? error.code : "internal",
          });
          return { id, story: undefined };
        }
      }),
    );
    for (const { id, story } of results) {
      if (story === undefined) continue;
      if (story === null) gone.add(id);
      else seen.push({ story, rank: ranks.get(id) ?? null, probe: false, at: sampledAt });
    }
  }
  return {
    seen,
    gone,
    fallback: attempted,
    cutShort: attempted < ids.length,
    failed,
    lastFailure,
  };
}

// A bulk request that failed, timed out or did not parse is logged and treated as absent.
async function bulk(ctx: Ctx, what: string, url: string): Promise<Map<number, BulkStory> | null> {
  try {
    return await bulkStories(ctx.fetch, url);
  } catch (error) {
    ctx.log.warn("hn.bulk_failed", {
      request: what,
      code: isAppError(error) ? error.code : "internal",
    });
    return null;
  }
}

/**
 * Reads the board, the followed stories and the scan's candidates. With the search API on, the
 * board comes from its front-page request; a board story missing there, or whose data is older
 * than `maxStaleMinutes`, is read from the official API, and so is the whole board when that
 * request fails. Followed stories come from one by-id request and are skipped when it fails. The
 * scan's candidates come from one filtered search and are skipped when it fails. The poll fails
 * only when no board story could be read at all.
 */
async function readAll(
  ctx: Ctx,
  config: HnConfig,
  ranks: ReadonlyMap<number, number>,
  follow: readonly number[],
  known: ReadonlySet<number>,
  sampledAt: number,
): Promise<BulkReads> {
  const board = [...ranks.keys()];
  const options = config.bulk;
  const gate = config.productReleases;
  const [front, byId, scan] =
    options === false
      ? [null, null, null]
      : await Promise.all([
          bulk(ctx, "front_page", frontPageUrl()),
          follow.length === 0 ? null : bulk(ctx, "by_id", byIdUrl(follow)),
          gate === false
            ? null
            : bulk(
                ctx,
                "scan",
                scanUrl({
                  minPoints: gate.minPoints,
                  minComments: gate.minComments,
                  postedSince: sampledAt - Math.min(gate.maxAgeHours, 5 * 24) * HOUR_MS,
                }),
              ),
        ]);
  if (scan !== null && scan.size >= PAGE_SIZE) {
    ctx.log.warn("hn.scan_truncated", { candidates: scan.size });
  }
  const hits = new Map<number, BulkStory>();
  for (const source of [front, byId, scan]) {
    for (const [id, story] of source ?? []) {
      const held = hits.get(id);
      if (held === undefined || held.updatedAt < story.updatedAt) hits.set(id, story);
    }
  }

  const seen: Seen[] = [];
  const use = (story: BulkStory, rank: number | null, probe: boolean) => {
    seen.push({ story, rank, probe, at: Math.min(story.updatedAt, sampledAt) });
  };
  const maxStaleMs = options === false ? 0 : options.maxStaleMinutes * MINUTE_MS;
  const official: number[] = [];
  for (const id of board) {
    const hit = front === null ? undefined : hits.get(id);
    if (hit === undefined || sampledAt - hit.updatedAt > maxStaleMs) official.push(id);
    else use(hit, ranks.get(id) ?? null, false);
  }
  let followedRead = 0;
  for (const id of follow) {
    const hit = byId === null ? undefined : hits.get(id);
    if (hit === undefined) continue;
    use(hit, null, false);
    followedRead += 1;
  }
  for (const [id, hit] of scan ?? []) {
    if (ranks.has(id) || known.has(id)) continue;
    use(hit, null, true);
  }

  const fallback = await readOfficial(ctx, config, official, ranks, sampledAt);
  // Every board story the search API did not give failed on the official API too: the upstream
  // is not serving, and the poll fails like the list failing.
  const fromBulk = seen.some((one) => one.rank !== null);
  if (!fromBulk && fallback.failed > 0 && fallback.failed === fallback.fallback) {
    throw fallback.lastFailure;
  }
  const age = (stories: readonly Seen[]): number | null => {
    const oldest = Math.max(-1, ...stories.map((one) => sampledAt - one.at));
    return oldest < 0 ? null : Math.round(oldest / 1000);
  };
  return {
    seen: [...fallback.seen, ...seen].toSorted(
      (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || Number(a.probe) - Number(b.probe),
    ),
    gone: fallback.gone,
    fallback: fallback.fallback,
    cutShort: fallback.cutShort,
    hits: seen.length,
    followedRead,
    oldestAgeSeconds: age(seen),
    oldestBoardAgeSeconds: age(seen.filter((one) => one.rank !== null)),
    scanned: scan === null ? null : new Set(scan.keys()),
  };
}

// A story found by the scan is watched only when it already looks like a fresh, discussed release.
function scanFilter(seen: Seen, config: HnConfig, sampledAt: number): boolean {
  const gate = config.productReleases;
  if (!seen.probe) return true;
  if (gate === false) return false;
  const { story } = seen;
  return (
    story.url !== null &&
    story.publishedAt <= sampledAt &&
    isRecentOffBoard(story.publishedAt, sampledAt) &&
    sampledAt - story.publishedAt <= gate.maxAgeHours * HOUR_MS &&
    story.points >= gate.minPoints &&
    story.comments >= gate.minComments
  );
}

async function watchedRow(
  ctx: Ctx,
  config: HnConfig,
  seen: Seen,
  tracked: ReadonlyMap<number, Row<TrackRow>>,
  published: ReadonlyMap<number, Row<PublishedRow>>,
): Promise<Watched | null> {
  const { story } = seen;
  const pub = published.get(story.id);
  if (pub !== undefined) return { kind: "published", row: pub };
  const row = tracked.get(story.id) ?? null;
  // A story the scan found whose page another story already holds is that story's duplicate.
  if (seen.probe && story.url !== null) {
    const owner = await urlOwner(ctx.state, story.url);
    if (owner !== null && owner !== story.id) return null;
  }
  // The first story seen with a page claims its address at once, so a duplicate later in the
  // same poll is already recognized.
  if (row === null) await claimUrl(ctx.state, config, story);
  return { kind: "track", row };
}

// Off the board now, and never seen on it: the story can qualify only as a product release.
function probeOnly(one: Observed): boolean {
  if (one.rank !== null) return false;
  const { watched } = one;
  if (watched.kind === "published") return false;
  return watched.row?.value.belowBoard ?? one.probe;
}

function currentVerdict(
  observed: Observed,
  fresh: ReadonlyMap<number, Verdict>,
  hash: string,
): StoredVerdict | null {
  const { watched, story } = observed;
  const stored = watched.row?.value.verdict ?? null;
  // A published story keeps the verdict it qualified with, whatever the prompt is now.
  if (watched.kind === "published") return stored;
  if (stored !== null && stored.prompt === hash) return stored;
  const answer = fresh.get(story.id);
  return answer === undefined ? null : { ...answer, prompt: hash };
}

function observe(one: Seen, watched: Watched, config: HnConfig): Observed {
  const before = watched.row === null ? [] : toSamples(watched.row.value.samples);
  const last = before.at(-1);
  const appended = last === undefined || one.at > last.at;
  const samples = appended
    ? keepSamples(
        before,
        { at: one.at, rank: one.rank, points: one.story.points, comments: one.story.comments },
        config,
      )
    : before;
  const newest = samples.at(-1)?.at ?? one.at;
  const sampled = sampledFeatures(samples, one.story.publishedAt, newest, config);
  if (sampled === undefined) {
    throw new AppError("internal", "A story's newest sample has no features", {
      details: { id: one.story.id },
    });
  }
  return { ...one, watched, samples, appended, sampled };
}

// The poll's time for a story seen off the board for the first time since it was on it, kept
// while it stays off, and cleared when it is back. A story never seen on the board has none.
function leftAtOf(one: Observed, sampledAt: number): number | null {
  if (one.rank !== null) return null;
  const row = one.watched.row?.value;
  if (row === undefined) return null;
  if (row.leftAt !== null) return row.leftAt;
  return row.samples.some(([, rank]) => rank !== null) ? sampledAt : null;
}

// The score of a story's newest sample, its gates measured over the samples before it.
function scoreOf(
  one: Observed,
  scoring: Scoring,
  config: HnConfig,
  relevance: Relevance | null,
  productRelease: ProductRelease | null,
): Score {
  const weight = relevanceWeight(relevance, config.relevance);
  return scoreStory({
    features: one.sampled.sample,
    history: {
      heat: one.sampled.history.map((features) => heatOf(features, scoring, weight)),
      ranks: one.sampled.history.map((features) => features.rank),
    },
    scoring,
    relevance,
    productRelease,
    productGate: config.productReleases,
  });
}

const round = (heat: number): number => Math.round(heat * 10) / 10;

function boardHeats(line: readonly LinePoint[]): number[] {
  const latest = line.at(-1);
  if (latest === undefined) return [];
  const cutoff = latest[0] - 24 * HOUR_MS;
  return line.filter(([at]) => at > cutoff).map(([, heat]) => heat);
}

// Published stories off the board, for the trend page's list of stories that left it: the most
// recently proposed `top`, with what this poll wrote for them.
function leftBoard(
  config: HnConfig,
  board: ReadonlyMap<number, number>,
  published: ReadonlyMap<number, Row<PublishedRow>>,
  written: ReadonlyMap<number, PublishedRow>,
  sampledAt: number,
): Board["left"] {
  const latest = new Map([...published].map(([id, row]) => [id, row.value]));
  for (const [id, row] of written) latest.set(id, row);
  return [...latest.values()]
    .filter((row) => !board.has(row.id) && isRecentOffBoard(row.publishedAt, sampledAt))
    .toSorted((a, b) => b.proposedAt - a.proposedAt || b.id - a.id)
    .slice(0, config.top)
    .map((row) => {
      const heat = lastHeat(row);
      const [, , points = 0, comments = 0] = row.samples.at(-1) ?? [];
      return {
        id: row.id,
        title: row.title,
        url: row.url,
        discussionUrl: discussionUrl(row.id),
        points,
        comments,
        heat,
        level: heatLevel(heat, config.heatLevels),
        line: boardHeats(row.line),
        proposedAt: row.proposedAt,
        leftAt: row.leftAt,
      };
    });
}

interface Counts {
  requests: number;
  state: number;
  entries: number;
}

// The poll's context with every outgoing request, state operation and entry operation counted,
// for the poll log line: a platform may cap each per invocation.
function counted(ctx: Ctx): { readonly ctx: Ctx; readonly counts: Counts } {
  const counts: Counts = { requests: 0, state: 0, entries: 0 };
  const { state, entries } = ctx;
  const count = <T>(kind: keyof Counts, run: () => Promise<T>): Promise<T> => {
    counts[kind] += 1;
    return run();
  };
  return {
    counts,
    ctx: {
      ...ctx,
      now: () => ctx.now(),
      fetch: (url, init) => count("requests", () => ctx.fetch(url, init)),
      state: {
        get: (partition, key) => count("state", () => state.get(partition, key)),
        put: (partition, key, value, opts) =>
          count("state", () => state.put(partition, key, value, opts)),
        delete: (partition, key) => count("state", () => state.delete(partition, key)),
        list: (partition, range) => count("state", () => state.list(partition, range)),
      },
      entries: {
        propose: (seed) => count("entries", () => entries.propose(seed)),
        revise: (key, change) => count("entries", () => entries.revise(key, change)),
        get: (key) => count("entries", () => entries.get(key)),
        pulse: (key, pulse) => count("entries", () => entries.pulse(key, pulse)),
      },
    },
  };
}

/**
 * One poll of Hacker News. See README.md for the steps, the requests, the state they keep and
 * the rules they apply. The official list failing, or no board story being readable, fails the
 * poll; a search request failing falls back or skips, and a model failure never fails it. The
 * poll stops starting work at the deadline, leaving every row it wrote consistent.
 */
export async function pollHn(outer: Ctx, config: HnConfig): Promise<PollSummary> {
  const { ctx, counts } = counted(outer);
  const sampledAt = ctx.now();
  const ids = await topStories(ctx.fetch);

  const ranks = new Map<number, number>();
  for (let index = 0; index < Math.min(ids.length, config.top); index++) {
    const id = ids[index];
    if (id !== undefined && !ranks.has(id)) ranks.set(id, index + 1);
  }
  const tracked = await listRows(ctx.state, TRACK, trackRowSchema);
  const published = await listRows(ctx.state, PUBLISHED, publishedRowSchema);
  const { follow, drop } = followed(config, ranks, tracked, published, sampledAt);
  // The scan leaves out stories it is not the way to read: published ones, and ones that have
  // been on the board, which are followed while they are fresh.
  const known = new Set(published.keys());
  for (const [id, row] of tracked) if (!row.value.belowBoard) known.add(id);
  const reads = await readAll(ctx, config, ranks, follow, known, sampledAt);

  const observed: Observed[] = [];
  const rankedVps: number[] = [];
  let cutShort = reads.cutShort;
  for (const one of reads.seen) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    if (!scanFilter(one, config, sampledAt)) continue;
    const watched = await watchedRow(ctx, config, one, tracked, published);
    if (watched === null) continue;
    const seen = observe(one, watched, config);
    if (seen.rank !== null && seen.sampled.hasVelocity) rankedVps.push(seen.sampled.sample.vp);
    observed.push(seen);
  }

  const activity = activityFactor(rankedVps, config.activity);
  const scoring = scaleByActivity(config, activity);

  const system = relevanceSystem(config.profile);
  const hash = await promptHash(system, relevanceSchema);
  const unjudged: Candidate[] = observed
    .filter((one) => one.watched.kind === "track" && currentVerdict(one, new Map(), hash) === null)
    .map((one) => ({
      id: one.story.id,
      title: one.story.title,
      url: one.story.url,
      belowBoard: probeOnly(one),
    }));
  const verdicts = await judge(
    ctx,
    config,
    system,
    selectBatch(unjudged, config.relevance.maxBatch),
    ctx.deadline - ctx.now() - WRITE_RESERVE_MS,
  );

  const board: Board["stories"] = [];
  let proposed = 0;
  let revised = 0;
  let dropped = 0;
  const refreshable: { readonly one: Observed; readonly earned: Facts | null }[] = [];
  const written = new Map<number, PublishedRow>();

  // A story found only by the scan that the scan no longer returns has fallen below its floors,
  // aged past its window or off its page: it is no longer a candidate.
  const unscanned = [...tracked.values()]
    .filter(
      (row) =>
        row.value.belowBoard &&
        !ranks.has(row.value.id) &&
        reads.scanned !== null &&
        !reads.scanned.has(row.value.id),
    )
    .map((row) => row.value.id);
  // A dead, deleted or missing story, one that aged out or fell past the follow limit, and a scan
  // candidate no longer returned are not tracked any further.
  for (const id of new Set([...reads.gone, ...drop, ...unscanned])) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    if (!tracked.has(id)) continue;
    await ctx.state.delete(TRACK, storyKey(id));
    dropped += 1;
  }

  for (const one of observed) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    const { story, sampled, watched } = one;
    const key = storyKey(story.id);
    const verdict = currentVerdict(one, verdicts, hash);
    const relevance: Relevance | null = verdict?.label ?? null;
    const weight = relevanceWeight(relevance, config.relevance);
    const heat = heatOf(sampled.sample, scoring, weight);
    // The display history gains a point with each new sample; scoring never reads it.
    const before = watched.row?.value.line ?? [];
    const newest = one.samples.at(-1);
    const line =
      one.appended && newest !== undefined
        ? extendLine(before, [newest.at, round(heat), newest.points])
        : before;
    const fields = {
      id: story.id,
      title: story.title,
      url: story.url,
      publishedAt: story.publishedAt,
      samples: one.samples.map(toTuple),
      verdict,
      line,
      leftAt: leftAtOf(one, sampledAt),
    };
    let isPublished = watched.kind === "published";

    if (watched.kind === "published") {
      const row = watched.row.value;
      const raised =
        one.appended && raisable(config, story, sampledAt)
          ? await raiseEntry(
              ctx,
              config,
              story,
              {
                ...scoreOf(one, scoring, config, relevance, null),
                points: story.points,
                comments: story.comments,
              },
              row,
            )
          : { facts: row.facts, earned: row.earned, revised: false };
      if (raised.revised) revised += 1;
      const value = {
        ...fields,
        proposedAt: row.proposedAt,
        facts: raised.facts,
        earned: raised.earned,
      };
      const changed =
        one.appended ||
        row.leftAt !== fields.leftAt ||
        row.facts !== raised.facts ||
        row.earned !== raised.earned;
      const fresh =
        !changed ||
        (await ctx.state.put(PUBLISHED, key, value, {
          ifVersion: watched.row.version,
          expiresAt: expiry(config, sampledAt),
        }));
      if (changed && fresh) written.set(story.id, value);
      // A story raised this poll is already waiting for its reading.
      if (fresh && !raised.revised) refreshable.push({ one, earned: raised.earned });
    } else {
      const belowBoard = probeOnly(one);
      const nominated = externalLink(story.url) && verdict?.nominated === true;
      const score = scoreOf(
        one,
        scoring,
        config,
        relevance,
        belowBoard || nominated ? { nominated, probeOnly: belowBoard } : null,
      );
      let qualifies = score.gates.length > 0;
      let productOnly = false;
      if (!qualifies && score.productQualified && sampled.sample.ageH > 0 && story.url !== null) {
        const owner = await urlOwner(ctx.state, story.url);
        qualifies = owner === null || owner === story.id;
        productOnly = qualifies;
      }
      if (qualifies) {
        const facts: Facts = {
          storyId: story.id,
          heat: score.heat,
          level: score.level,
          relevance,
          gates: [...score.gates],
          productRelease: productOnly,
          points: story.points,
          comments: story.comments,
          qualifiedAt: sampledAt,
        };
        const { created } = await ctx.entries.propose({
          key: String(story.id),
          url: proposalUrl(story),
          title: story.title,
          publishedAt: story.publishedAt,
          tags: relevance === null ? [] : [relevance],
          facts,
          origin: { name: "Hacker News", icon: config.icon },
          figure: null,
        });
        const value = { ...fields, proposedAt: sampledAt, facts, earned: facts };
        await ctx.state.put(PUBLISHED, key, value, {
          ifVersion: 0,
          expiresAt: expiry(config, sampledAt),
        });
        written.set(story.id, value);
        await ctx.state.delete(TRACK, key);
        isPublished = true;
        if (created) proposed += 1;
        ctx.log.info("hn.proposed", {
          id: story.id,
          gates: [...score.gates],
          productRelease: productOnly,
          heat: score.heat,
          created,
        });
      } else if (
        one.appended ||
        watched.row === null ||
        watched.row.value.belowBoard !== belowBoard ||
        watched.row.value.leftAt !== fields.leftAt ||
        watched.row.value.verdict?.prompt !== verdict?.prompt ||
        watched.row.value.verdict?.label !== verdict?.label
      ) {
        await ctx.state.put(
          TRACK,
          key,
          { ...fields, belowBoard },
          { ifVersion: watched.row?.version ?? 0, expiresAt: expiry(config, sampledAt) },
        );
      }
    }
    if (one.rank !== null) {
      board.push({
        id: story.id,
        rank: one.rank,
        title: story.title,
        url: story.url,
        discussionUrl: discussionUrl(story.id),
        points: story.points,
        comments: story.comments,
        heat,
        level: heatLevel(heat, scoring.heatLevels),
        line: boardHeats(line),
        relevance,
        published: isPublished,
      });
    }
  }

  for (const { one, earned } of refreshable) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    if (await refresh(ctx, config, one.story, earned, sampledAt)) revised += 1;
  }

  if (!cutShort) {
    const value: Board = {
      at: sampledAt,
      stories: board.toSorted((a, b) => a.rank - b.rank),
      left: leftBoard(config, ranks, published, written, sampledAt),
    };
    await ctx.state.put(META, BOARD_KEY, value);
  }

  // An entry's pulse follows its display history, set only when this poll added a point to it.
  // It is display only, so it comes after the board: running out of time here costs no board.
  let pulsed = 0;
  for (const [id, row] of written) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    const pulse = pulseOf(row.line);
    if (pulse === null) continue;
    await ctx.entries.pulse(String(id), pulse);
    pulsed += 1;
  }

  const summary = { board: board.length, proposed, revised, dropped, cutShort };
  ctx.log.info("hn.polled", {
    ...summary,
    activity,
    observed: observed.length,
    bulkHits: reads.hits,
    followed: follow.length,
    followedRead: reads.followedRead,
    pulsed,
    fallbackRequests: reads.fallback,
    oldestBulkAgeSeconds: reads.oldestAgeSeconds,
    oldestBoardAgeSeconds: reads.oldestBoardAgeSeconds,
    requests: counts.requests,
    stateOperations: counts.state,
    entryOperations: counts.entries,
  });
  return summary;
}

/**
 * Revises a published story whose discussion grew by `minNewComments` since its last reading, at
 * least `intervalMinutes` after it, while the story is younger than `maxAgeHours`. Only an entry
 * at rest on the site is revised; one being read, waiting to be read, or discarded is not. A
 * refused revision is tried again next poll. The revision carries the facts the story has earned,
 * so the new reading is judged on the hottest the story has run.
 */
async function refresh(
  ctx: Ctx,
  config: HnConfig,
  story: Story,
  earned: Facts | null,
  sampledAt: number,
): Promise<boolean> {
  const rule = config.refresh;
  if (sampledAt - story.publishedAt > rule.maxAgeHours * HOUR_MS) return false;
  const reading = await latestReading(ctx.state, story.id);
  if (reading === null) return false;
  if (sampledAt - reading.at < rule.intervalMinutes * MINUTE_MS) return false;
  if (story.comments - reading.comments < rule.minNewComments) return false;
  const key = String(story.id);
  const entry = await ctx.entries.get(key);
  if (entry?.status !== "listed") return false;
  const carried = entryFacts(entry);
  const facts = earned === null || carried === null ? null : raiseFacts(carried, earned);
  const revised = await ctx.entries.revise(key, {
    title: story.title,
    reason: "discussion_grew",
    ...(facts === null ? {} : { facts }),
  });
  ctx.log.info(revised ? "hn.revised" : "hn.revision_deferred", {
    id: story.id,
    comments: story.comments,
    since: reading.comments,
  });
  return revised;
}
