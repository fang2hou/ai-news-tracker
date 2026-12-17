import type { PollContext } from "@tracker/engine";
import { AppError, parse } from "@tracker/kernel";
import { z } from "zod";

import { watchOrigin } from "../config.ts";
import type { ChangelogConfig, GitHubWatch } from "../config.ts";
import { proposeRelease, reviseRelease } from "../entries.ts";
import type { Facts } from "../facts.ts";
import { healLatest, lacksEarlier } from "../latest.ts";
import { GitHubPause, MAX_ETAG_LENGTH, createGitHubApi, requestsPerRun } from "./api.ts";
import type { GitHubApi } from "./api.ts";
import { collect } from "./collect.ts";
import type { GitHubRelease } from "./collect.ts";

const PARTITION = "github";
const RUN_PARTITION = "github-run";
const RUN_KEY = "run";
const HOUR_MS = 3_600_000;
// Far more than a list holds, so a release that slides out of the list and back is still known.
const MAX_KNOWN = 100;
const MAX_TAGS = 20;

const validator = z.string().min(1).max(MAX_ETAG_LENGTH).nullable();
const repoStateSchema = z.strictObject({
  validators: z.strictObject({ releases: validator, tags: validator, file: validator }),
  tags: z.array(z.string()).max(MAX_TAGS),
  known: z.array(z.string()).max(MAX_KNOWN),
});
type RepoState = z.infer<typeof repoStateSchema>;

const runStateSchema = z.strictObject({
  // Until when GitHub is not asked, after it rate limited the source.
  until: z.number().int().nonnegative().nullable(),
  // The repository the next run starts with, so a run that stops early does not starve the
  // repositories after it.
  next: z.string().nullable(),
});
type RunState = z.infer<typeof runStateSchema>;

const VERSION = /(\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?)/u;

// A release named only for its tag says nothing in a list of several projects, so the label
// leads unless the name already carries it.
export function githubTitle(watch: GitHubWatch, release: GitHubRelease): string {
  const given = release.name?.trim() ?? "";
  if (given !== "" && given.toLowerCase().includes(watch.label.toLowerCase())) return given;
  return `${watch.label} ${given === "" ? release.tag : given}`;
}

export function githubKey(repo: string, tag: string): string {
  return ["github", ...repo.split("/"), tag].map(encodeURIComponent).join("/");
}

function proposal(watch: GitHubWatch, release: GitHubRelease) {
  return {
    watch: watch.repo,
    key: githubKey(watch.repo, release.tag),
    url: release.url,
    title: githubTitle(watch, release),
    publishedAt: release.publishedAt,
    tags: [watch.repo],
    origin: watchOrigin(watch),
    identity: {
      kind: "github" as const,
      repo: watch.repo,
      tag: release.tag,
      version: VERSION.exec(release.tag)?.[1] ?? null,
    },
    notes: release.notes,
  };
}

async function pollRepo(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
  api: GitHubApi,
  watch: GitHubWatch,
): Promise<void> {
  const row = await ctx.state.get(PARTITION, watch.repo);
  const state: RepoState | null =
    row === null ? null : parse(repoStateSchema, row.value, "GitHub repository state");
  // A row written before `earlier` was kept gets it from the known tags once, with no request.
  if (state !== null && (await lacksEarlier(ctx.state, watch.repo))) {
    const keys = state.known.map((tag) => githubKey(watch.repo, tag));
    const healed = await healLatest(ctx, watch.repo, keys);
    if (healed !== null) ctx.log.info("changelog.latest_healed", { repo: watch.repo, healed });
  }
  const collected = await collect(api, watch, state);
  if (collected.kind === "unchanged") {
    ctx.log.debug("github.unchanged", { repo: watch.repo });
    return;
  }
  const eligible = collected.releases.filter((release) => watch.prereleases || !release.prerelease);
  const known = new Set(state?.known ?? []);
  const isFresh = (at: number): boolean => ctx.now() - at <= config.freshHours * HOUR_MS;
  const newest = eligible[0];
  // A first look announces only the newest release, and only when it is dated: an undated one
  // (a tag) may be years old.
  const fresh =
    state === null
      ? newest !== undefined && newest.publishedAt !== null
        ? [newest]
        : []
      : eligible.filter((release) => !known.has(release.tag)).toReversed();
  const candidates =
    state === null
      ? []
      : eligible.filter(
          (release) =>
            known.has(release.tag) &&
            (release.publishedAt === null || isFresh(release.publishedAt)),
        );

  const fields = { repo: watch.repo };
  for (const release of fresh) await proposeRelease(ctx, proposal(watch, release), fields);
  let settled = true;
  for (const release of candidates) {
    const { key, title, origin, identity, notes } = proposal(watch, release);
    const revised = await reviseRelease(
      ctx,
      config,
      { key, title, origin, version: identity.version, notes },
      fields,
    );
    settled = revised && settled;
  }
  if (!settled) return;

  // Every listed tag is recorded, prereleases included, so turning prereleases on later does
  // not announce old ones.
  const next: RepoState = {
    validators: collected.validators,
    tags: collected.tags.slice(0, MAX_TAGS),
    known: [...new Set([...collected.releases.map((release) => release.tag), ...known])]
      .filter((tag) => tag.length <= 256)
      .slice(0, MAX_KNOWN),
  };
  // Checked before it is written, so a row that would not read back is never stored.
  parse(repoStateSchema, next, "GitHub repository state");
  const written = await ctx.state.put(PARTITION, watch.repo, next, {
    ifVersion: row?.version ?? 0,
  });
  if (!written) {
    throw new AppError("conflict", `The state of ${watch.repo} changed during the poll`, {
      details: { repo: watch.repo },
    });
  }
  ctx.log.info("github.polled", { repo: watch.repo, proposed: fresh.length });
}

function rotate(watches: readonly GitHubWatch[], first: string | null): GitHubWatch[] {
  const at = watches.findIndex((watch) => watch.repo === first);
  return at <= 0 ? [...watches] : [...watches.slice(at), ...watches.slice(0, at)];
}

export interface RepoFailure {
  readonly product: string;
  readonly error: AppError;
}

/**
 * Polls every watched repository, within this run's share of GitHub requests. A rate limit is
 * not a failure: it stops GitHub for this run, and the time it lifts is stored so later runs
 * skip GitHub until then. Repositories left over start the next run. A repository that fails
 * is returned with its name, and the rest carry on.
 */
export async function pollGitHub(
  ctx: PollContext<Facts>,
  config: ChangelogConfig,
  asAppError: (error: unknown) => AppError,
): Promise<RepoFailure[]> {
  const watches = config.watch.filter((watch) => watch.kind === "github");
  if (watches.length === 0) return [];
  const row = await ctx.state.get(RUN_PARTITION, RUN_KEY);
  const run: RunState =
    row === null
      ? { until: null, next: null }
      : parse(runStateSchema, row.value, "GitHub run state");
  if (run.until !== null && ctx.now() < run.until) {
    ctx.log.info("github.paused", { until: run.until });
    return [];
  }

  const token =
    config.githubTokenSecret === undefined ? null : await ctx.secrets.get(config.githubTokenSecret);
  const api = createGitHubApi(ctx, {
    token,
    budget: requestsPerRun(token !== null, config.pollEveryMinutes),
  });
  const failures: RepoFailure[] = [];
  let next: RunState = { until: null, next: null };
  for (const watch of rotate(watches, run.next)) {
    if (ctx.now() >= ctx.deadline) {
      ctx.log.warn("changelog.deadline_reached", { next: watch.repo });
      next = { until: null, next: watch.repo };
      break;
    }
    try {
      api.begin();
      await pollRepo(ctx, config, api, watch);
    } catch (cause) {
      if (cause instanceof GitHubPause) {
        ctx.log.info(cause.until === null ? "github.share_spent" : "github.rate_limited", {
          next: watch.repo,
          ...(cause.until === null ? {} : { until: cause.until }),
        });
        next = { until: cause.until, next: watch.repo };
        break;
      }
      const error = asAppError(cause);
      ctx.log.warn("changelog.repo_failed", { repo: watch.repo, code: error.code });
      failures.push({ product: watch.repo, error });
    }
  }
  if (next.until === null && api.pausedUntil !== null) next = { ...next, until: api.pausedUntil };
  if (next.until !== run.until || next.next !== run.next) {
    parse(runStateSchema, next, "GitHub run state");
    await ctx.state.put(RUN_PARTITION, RUN_KEY, next);
  }
  return failures;
}
