import { promptHash } from "@tracker/engine";
import type { PollContext, SourceState } from "@tracker/engine";
import { isAppError, sha256Hex } from "@tracker/kernel";
import { z } from "zod";

import { discussionUrl, story as readStory, topStories } from "./api.ts";
import type { Story } from "./api.ts";
import type { HnConfig, Relevance } from "./config.ts";
import type { Facts } from "./facts.ts";
import { relevanceSchema, relevanceSystem } from "./prompt.ts";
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
import type { Sampled, Sample } from "./scoring.ts";
import {
  BOARD_KEY,
  CURSOR_KEY,
  META,
  PUBLISHED,
  READING,
  TRACK,
  URLS,
  cursorSchema,
  getRow,
  keepSamples,
  publishedRowSchema,
  readRow,
  readingRowSchema,
  storyKey,
  toSamples,
  toTuple,
  trackRowSchema,
  urlRowSchema,
} from "./state.ts";
import type { Board, PublishedRow, Row, StoredVerdict, TrackRow } from "./state.ts";
import { canonicalUrl } from "./text.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
// The title screen must answer this long before the deadline, so the rows it informs are
// written in time.
const WRITE_RESERVE_MS = 30_000;
const MAX_PUBLISHED_ROWS = 1000;

type Ctx = PollContext<Facts>;

// A story this poll read: where it ranked, and whether the product-release scan found it.
interface Seen {
  readonly story: Story;
  readonly rank: number | null;
  readonly probe: boolean;
}

type Watched =
  | { readonly kind: "track"; readonly row: Row<TrackRow> | null }
  | { readonly kind: "published"; readonly row: Row<PublishedRow> };

interface Observed extends Seen {
  readonly watched: Watched;
  readonly samples: Sample[];
  readonly sampled: Sampled;
}

export interface PollSummary {
  readonly board: number;
  readonly proposed: number;
  readonly revised: number;
  readonly dropped: number;
  readonly cutShort: boolean;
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

// The tracked stories whose turn it is: up to `limit` rows in id order after the cursor, wrapping
// to the lowest id, each once.
async function rotationRows(
  state: SourceState,
  after: string | null,
  limit: number,
): Promise<Row<TrackRow>[]> {
  const from = after === null ? undefined : `${after}\u0000`;
  const head = await state.list(TRACK, { ...(from === undefined ? {} : { from }), limit });
  const wrapped =
    after === null || head.length >= limit
      ? []
      : await state.list(TRACK, {
          limit: limit - head.length,
          ...(from === undefined ? {} : { to: from }),
        });
  const seen = new Set<string>();
  const rows: Row<TrackRow>[] = [];
  for (const stored of [...head, ...wrapped]) {
    if (seen.has(stored.key)) continue;
    seen.add(stored.key);
    rows.push(readRow(trackRowSchema, stored, "hn track row"));
  }
  return rows;
}

// One window of the band below the board, a different one each poll, for the product-release
// gate. Stories already being read take no slot.
function scanWindow(
  ids: readonly number[],
  ranks: Map<number, number | null>,
  config: HnConfig,
  sampledAt: number,
): Set<number> {
  const gate = config.productReleases;
  const probes = new Set<number>();
  if (gate === false || gate.scanDepth <= config.top) return probes;
  const windows = Math.ceil((gate.scanDepth - config.top) / gate.scanPerPoll);
  const window = Math.floor(sampledAt / (config.pollEveryMinutes * MINUTE_MS)) % windows;
  const start = config.top + window * gate.scanPerPoll;
  for (const id of ids.slice(start, Math.min(start + gate.scanPerPoll, gate.scanDepth))) {
    if (ranks.has(id)) continue;
    ranks.set(id, null);
    probes.add(id);
  }
  return probes;
}

/**
 * Reads the stories `concurrency` at a time and stops starting reads at the deadline. A story that
 * cannot be read is left out; if every story the board and the rotation asked for failed, the
 * upstream is not serving and the poll fails like the list failing. `gone` holds the stories that
 * are dead, deleted, missing or not stories.
 */
async function readStories(
  ctx: Ctx,
  config: HnConfig,
  ranks: ReadonlyMap<number, number | null>,
  probes: ReadonlySet<number>,
): Promise<{ seen: Seen[]; gone: Set<number>; attempted: Set<number> }> {
  const ids = [...ranks.keys()];
  const seen: Seen[] = [];
  const gone = new Set<number>();
  const attempted = new Set<number>();
  let asked = 0;
  let failed = 0;
  let lastFailure: unknown;
  for (let offset = 0; offset < ids.length; offset += config.fetchConcurrency) {
    if (ctx.now() >= ctx.deadline) break;
    const wave = ids.slice(offset, offset + config.fetchConcurrency);
    const results = await Promise.all(
      wave.map(async (id) => {
        attempted.add(id);
        if (!probes.has(id)) asked += 1;
        try {
          return { id, story: await readStory(ctx.fetch, id) };
        } catch (error) {
          if (!probes.has(id)) {
            failed += 1;
            lastFailure = error;
          }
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
      if (story === null) {
        gone.add(id);
        continue;
      }
      seen.push({ story, rank: ranks.get(id) ?? null, probe: probes.has(id) });
    }
  }
  if (asked > 0 && failed === asked) throw lastFailure;
  return { seen, gone, attempted };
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
    sampledAt - story.publishedAt <= gate.maxAgeHours * HOUR_MS &&
    story.points >= gate.minPoints &&
    story.comments >= gate.minComments
  );
}

async function watchedRow(
  ctx: Ctx,
  config: HnConfig,
  seen: Seen,
  published: ReadonlyMap<number, Row<PublishedRow>>,
  rotation: ReadonlyMap<number, Row<TrackRow>>,
): Promise<Watched | null> {
  const { story } = seen;
  const pub = published.get(story.id);
  if (pub !== undefined) return { kind: "published", row: pub };
  const row =
    rotation.get(story.id) ?? (await getRow(ctx.state, TRACK, storyKey(story.id), trackRowSchema));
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

/**
 * One poll of Hacker News. See README.md for the steps, the state they keep and the rules they
 * apply. A story failing to load is skipped; the list failing, or every story failing, fails the
 * poll. A model failure never does. The poll stops starting work at the deadline, leaving every
 * row it wrote consistent, and the rotation resumes after the last story whose turn finished.
 */
export async function pollHn(ctx: Ctx, config: HnConfig): Promise<PollSummary> {
  const sampledAt = ctx.now();
  const ids = await topStories(ctx.fetch);

  const ranks = new Map<number, number | null>();
  for (let index = 0; index < Math.min(ids.length, config.top); index++) {
    const id = ids[index];
    if (id !== undefined && !ranks.has(id)) ranks.set(id, index + 1);
  }
  const cursor = await getRow(ctx.state, META, CURSOR_KEY, cursorSchema);
  const after = cursor?.value.after ?? null;
  const limit = Math.max(config.top, config.trackLimit);
  // The board comes first; tracked stories fill the slots it leaves. A tracked story already on
  // the board takes its turn without a slot, and the rotation stops at the first story with no
  // slot left, so that story is first next time.
  const turns: Row<TrackRow>[] = [];
  for (const row of await rotationRows(ctx.state, after, config.trackLimit)) {
    if (!ranks.has(row.value.id)) {
      if (ranks.size >= limit) break;
      ranks.set(row.value.id, null);
    }
    turns.push(row);
  }
  const probes = scanWindow(ids, ranks, config, sampledAt);
  const { seen, gone, attempted } = await readStories(ctx, config, ranks, probes);

  const publishedRows = await ctx.state.list(PUBLISHED, { limit: MAX_PUBLISHED_ROWS });
  const published = new Map(
    publishedRows.map((stored) => {
      const row = readRow(publishedRowSchema, stored, "hn published row");
      return [row.value.id, row] as const;
    }),
  );
  const rotation = new Map(turns.map((row) => [row.value.id, row]));

  const observed: Observed[] = [];
  const rankedVps: number[] = [];
  let cutShort = attempted.size < ranks.size;
  for (const one of seen) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    if (!scanFilter(one, config, sampledAt)) continue;
    const watched = await watchedRow(ctx, config, one, published, rotation);
    if (watched === null) continue;
    const before = watched.row === null ? [] : toSamples(watched.row.value.samples);
    const samples = keepSamples(
      before,
      { at: sampledAt, rank: one.rank, points: one.story.points, comments: one.story.comments },
      config,
    );
    const sampled = sampledFeatures(samples, one.story.publishedAt, sampledAt, config);
    if (sampled === undefined) continue;
    if (sampled.sample.rank !== null && sampled.hasVelocity) rankedVps.push(sampled.sample.vp);
    observed.push({ ...one, watched, samples, sampled });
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

  // A turn is finished once its story was asked for and its row settled: written, moved or dropped
  // below, or left alone because the story could not be read. A story read but not yet observed
  // when the deadline came has not finished its turn.
  const read = new Set(seen.map((one) => one.story.id));
  const observedIds = new Set(observed.map((one) => one.story.id));
  const finished = new Set<number>(
    [...attempted].filter((id) => !observedIds.has(id) && !(cutShort && read.has(id))),
  );
  const board: Board["stories"] = [];
  let proposed = 0;
  let dropped = 0;
  const refreshable: Observed[] = [];

  for (const id of gone) {
    if (!rotation.has(id)) continue;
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
    const fields = {
      id: story.id,
      title: story.title,
      url: story.url,
      publishedAt: story.publishedAt,
      samples: one.samples.map(toTuple),
      verdict,
    };
    let isPublished = watched.kind === "published";

    if (watched.kind === "published") {
      const written = await ctx.state.put(
        PUBLISHED,
        key,
        { ...fields, proposedAt: watched.row.value.proposedAt },
        { ifVersion: watched.row.version, expiresAt: expiry(config, sampledAt) },
      );
      if (written) refreshable.push(one);
    } else {
      const belowBoard = probeOnly(one);
      const nominated = externalLink(story.url) && verdict?.nominated === true;
      const score = scoreStory({
        features: sampled.sample,
        history: {
          heat: sampled.history.map((features) => heatOf(features, scoring, weight)),
          ranks: sampled.history.map((features) => features.rank),
        },
        scoring,
        relevance,
        productRelease: belowBoard || nominated ? { nominated, probeOnly: belowBoard } : null,
        productGate: config.productReleases,
      });
      let qualifies = score.gates.length > 0;
      let productOnly = false;
      if (!qualifies && score.productQualified && sampled.sample.ageH > 0 && story.url !== null) {
        const owner = await urlOwner(ctx.state, story.url);
        qualifies = owner === null || owner === story.id;
        productOnly = qualifies;
      }
      if (qualifies) {
        const { created } = await ctx.entries.propose({
          key: String(story.id),
          url: proposalUrl(story),
          title: story.title,
          publishedAt: story.publishedAt,
          tags: relevance === null ? [] : [relevance],
          facts: {
            storyId: story.id,
            heat: score.heat,
            level: score.level,
            relevance,
            gates: [...score.gates],
            productRelease: productOnly,
            points: story.points,
            comments: story.comments,
            qualifiedAt: sampledAt,
          },
        });
        await ctx.state.put(
          PUBLISHED,
          key,
          { ...fields, proposedAt: sampledAt },
          { ifVersion: 0, expiresAt: expiry(config, sampledAt) },
        );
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
        sampled.sample.rank === null &&
        sampled.sample.ageH > config.gates.burst.maxAgeHours
      ) {
        await ctx.state.delete(TRACK, key);
        dropped += 1;
      } else {
        await ctx.state.put(
          TRACK,
          key,
          { ...fields, belowBoard },
          { ifVersion: watched.row?.version ?? 0, expiresAt: expiry(config, sampledAt) },
        );
      }
    }
    finished.add(story.id);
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
        relevance,
        published: isPublished,
      });
    }
  }

  let revised = 0;
  for (const one of refreshable) {
    if (ctx.now() >= ctx.deadline) {
      cutShort = true;
      break;
    }
    if (await refresh(ctx, config, one.story, sampledAt)) revised += 1;
  }

  // The rotation resumes after the last story whose turn finished, with every turn before it.
  let resume = after;
  for (const row of turns) {
    if (!finished.has(row.value.id)) break;
    resume = storyKey(row.value.id);
  }
  await ctx.state.put(META, CURSOR_KEY, { after: resume });
  if (!cutShort) {
    const value: Board = { at: sampledAt, stories: board.toSorted((a, b) => a.rank - b.rank) };
    await ctx.state.put(META, BOARD_KEY, value);
  }
  const summary = { board: board.length, proposed, revised, dropped, cutShort };
  ctx.log.info("hn.polled", { ...summary, activity, observed: observed.length });
  return summary;
}

// The newest reading of a story, which the refresh rule measures from.
async function latestReading(state: SourceState, id: number) {
  const prefix = storyKey(id);
  const [stored] = await state.list(READING, {
    from: `${prefix}:`,
    to: `${prefix};`,
    reverse: true,
    limit: 1,
  });
  return stored === undefined ? null : readRow(readingRowSchema, stored, "hn reading row").value;
}

/**
 * Revises a published story whose discussion grew by `minNewComments` since its last reading, at
 * least `intervalMinutes` after it, while the story is younger than `maxAgeHours`. Only an entry
 * at rest on the site is revised; one being read, waiting to be read, or discarded is not. A
 * refused revision is tried again next poll.
 */
async function refresh(
  ctx: Ctx,
  config: HnConfig,
  story: Story,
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
  const revised = await ctx.entries.revise(key, { title: story.title, reason: "discussion_grew" });
  ctx.log.info(revised ? "hn.revised" : "hn.revision_deferred", {
    id: story.id,
    comments: story.comments,
    since: reading.comments,
  });
  return revised;
}
