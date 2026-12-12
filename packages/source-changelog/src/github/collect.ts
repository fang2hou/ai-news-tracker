import { AppError, parse } from "@tracker/kernel";
import { z } from "zod";

import type { GitHubWatch } from "../config.ts";
import type { GitHubApi } from "./api.ts";

// Newest first. A release list is sorted by creation date and a tag list by name, newest first
// for the version tags projects use.
const LIST_SIZE = 20;

export interface GitHubRelease {
  // The release's identity in the repository: its tag, or its version in a changelog file.
  readonly tag: string;
  readonly name: string | null;
  readonly notes: string;
  readonly publishedAt: number | null;
  readonly url: string;
  readonly prerelease: boolean;
}

export interface Validators {
  readonly releases: string | null;
  readonly tags: string | null;
  readonly file: string | null;
}

export interface Previous {
  readonly validators: Validators;
  // The tag names last listed, for a poll where the tag list is unchanged but the changelog
  // file is not.
  readonly tags: readonly string[];
}

export type Collected =
  | { readonly kind: "unchanged" }
  | {
      readonly kind: "collected";
      // Newest first, drafts left out.
      readonly releases: readonly GitHubRelease[];
      readonly validators: Validators;
      readonly tags: readonly string[];
    };

const releasesSchema = z.array(
  z.object({
    tag_name: z.string().min(1).max(256),
    name: z.string().nullable(),
    body: z.string().nullish(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    published_at: z.iso.datetime({ offset: true }).nullable(),
  }),
);
const tagsSchema = z.array(z.object({ name: z.string().min(1).max(256) }));

const SEMVER_PRERELEASE = /\d+\.\d+(?:\.\d+)?-[0-9a-z]/iu;
const SECTION_HEADING = /^#{1,6}[ \t]+\[?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:[\s\])]|$)/gimu;
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/u;

function json(body: string, what: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch (cause) {
    throw new AppError("invalid_response", `GitHub sent ${what} that is not JSON`, { cause });
  }
}

function notFound(repo: string, what: string): AppError {
  return new AppError("not_found", `GitHub has no ${what} for ${repo}`, { details: { repo } });
}

export function releasePage(repo: string, tag: string): string {
  return `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
}

/**
 * The version sections of a changelog file, newest first as the file lists them: a heading of
 * any level that starts with `x.y.z` (optionally `[x.y.z]` or `vx.y.z`) opens a section that
 * runs to the next one. A date written in the heading, as in `## [1.2.0] - 2026-11-30`, dates it.
 */
export function changelogSections(
  text: string,
): { readonly version: string; readonly notes: string; readonly publishedAt: number | null }[] {
  const headings = [...text.matchAll(SECTION_HEADING)];
  return headings.flatMap((heading, index) => {
    const version = heading[1];
    if (version === undefined) return [];
    const lineEnd = text.indexOf("\n", heading.index);
    const start = lineEnd === -1 ? text.length : lineEnd + 1;
    const date = ISO_DATE.exec(
      text.slice(heading.index, lineEnd === -1 ? undefined : lineEnd),
    )?.[1];
    const at = date === undefined ? Number.NaN : Date.parse(`${date}T00:00:00Z`);
    return [
      {
        version,
        notes: text.slice(start, headings[index + 1]?.index).trim(),
        publishedAt: Number.isFinite(at) ? at : null,
      },
    ];
  });
}

function fromChangelog(watch: GitHubWatch, text: string): GitHubRelease[] {
  const path = watch.changelogPath.split("/").map(encodeURIComponent).join("/");
  const url = `https://github.com/${watch.repo}/blob/HEAD/${path}`;
  return changelogSections(text).map((section) => ({
    tag: section.version,
    name: null,
    notes: section.notes,
    publishedAt: section.publishedAt,
    url,
    prerelease: section.version.includes("-"),
  }));
}

function contentsPath(watch: GitHubWatch): string {
  return `contents/${watch.changelogPath.split("/").map(encodeURIComponent).join("/")}`;
}

async function changelogFile(
  api: GitHubApi,
  watch: GitHubWatch,
  previous: Previous | null,
): Promise<Collected> {
  const file = await api.get(watch.repo, contentsPath(watch), {
    etag: previous?.validators.file ?? null,
    raw: true,
  });
  if (file.status === 304) return { kind: "unchanged" };
  if (file.status === 404) throw notFound(watch.repo, watch.changelogPath);
  return {
    kind: "collected",
    releases: fromChangelog(watch, file.body),
    validators: { releases: null, tags: null, file: file.etag },
    tags: [],
  };
}

// Tags carry no notes and no dates; each takes its section of the changelog file, when the file
// has one. With no tags at all, the changelog file alone is read, as the predecessor did.
async function tagsWithChangelog(
  api: GitHubApi,
  watch: GitHubWatch,
  previous: Previous | null,
): Promise<Collected> {
  const tags = await api.get(watch.repo, `tags?per_page=${LIST_SIZE}`, {
    etag: previous?.validators.tags ?? null,
  });
  if (tags.status === 404) throw notFound(watch.repo, "repository");
  // An unchanged tag list needs the file only if it changed; a changed one needs the file's text.
  const file = await api.get(watch.repo, contentsPath(watch), {
    etag: tags.status === 304 ? (previous?.validators.file ?? null) : null,
    raw: true,
  });
  if (tags.status === 304 && file.status === 304) return { kind: "unchanged" };
  const names =
    tags.status === 200
      ? parse(tagsSchema, json(tags.body, "tags"), "GitHub tags").map((tag) => tag.name)
      : [...(previous?.tags ?? [])];
  const text = file.status === 200 ? file.body : null;
  const validators: Validators = {
    releases: null,
    tags: tags.status === 200 ? tags.etag : (previous?.validators.tags ?? null),
    file: file.status === 200 ? file.etag : null,
  };
  if (names.length === 0) {
    return {
      kind: "collected",
      releases: text === null ? [] : fromChangelog(watch, text),
      validators,
      tags: [],
    };
  }
  const sections = new Map(
    (text === null ? [] : changelogSections(text)).map((section) => [section.version, section]),
  );
  const releases = names.map((tag) => {
    const section = sections.get(tag.replace(/^v/iu, ""));
    return {
      tag,
      name: null,
      notes: section?.notes ?? "",
      publishedAt: section?.publishedAt ?? null,
      url: releasePage(watch.repo, tag),
      prerelease: SEMVER_PRERELEASE.test(tag),
    };
  });
  return { kind: "collected", releases, validators, tags: names };
}

function fromApi(watch: GitHubWatch, release: z.infer<typeof releasesSchema>[number]) {
  return {
    tag: release.tag_name,
    name: release.name,
    notes: release.body ?? "",
    publishedAt: release.published_at === null ? null : Date.parse(release.published_at),
    url: releasePage(watch.repo, release.tag_name),
    prerelease: release.prerelease,
  };
}

const NO_VALIDATORS: Validators = { releases: null, tags: null, file: null };

// GitHub Releases. A list of prereleases only (Codex ships several alphas a day) can hide the
// newest stable release, so it is fetched on its own when prereleases do not count. A repository
// with no releases at all falls back to its tags, as the predecessor did.
async function githubReleases(
  api: GitHubApi,
  watch: GitHubWatch,
  previous: Previous | null,
): Promise<Collected> {
  const list = await api.get(watch.repo, `releases?per_page=${LIST_SIZE}`, {
    etag: previous?.validators.releases ?? null,
  });
  if (list.status === 304) return { kind: "unchanged" };
  if (list.status === 404) throw notFound(watch.repo, "repository");
  const listed = parse(releasesSchema, json(list.body, "releases"), "GitHub releases").filter(
    (release) => !release.draft,
  );
  if (listed.length === 0) {
    // No validator is kept for an empty list, so the next poll looks for a first release again.
    // The tag and changelog fallbacks know nothing of a tag prefix, so a watch that sets one has
    // no releases yet rather than another component's tags.
    return watch.tagPrefix === ""
      ? tagsWithChangelog(api, watch, previous)
      : { kind: "collected", releases: [], validators: NO_VALIDATORS, tags: [] };
  }
  const counts = (release: { tag_name: string }): boolean =>
    release.tag_name.startsWith(watch.tagPrefix);
  const published = listed.filter(counts).map((release) => fromApi(watch, release));
  if (!watch.prereleases && published.every((release) => release.prerelease)) {
    const latest = await api.get(watch.repo, "releases/latest");
    if (latest.status === 200) {
      const [release] = parse(releasesSchema, [json(latest.body, "a release")], "GitHub release");
      if (release !== undefined && !release.draft && counts(release)) {
        published.push(fromApi(watch, release));
      }
    }
  }
  return {
    kind: "collected",
    releases: published,
    validators: { releases: list.etag, tags: null, file: null },
    tags: [],
  };
}

const STRATEGIES = {
  releases: githubReleases,
  tags: tagsWithChangelog,
  changelog: changelogFile,
} as const;

/** What the repository shows now, by the watch's strategy, or `unchanged` when GitHub says so. */
export function collect(
  api: GitHubApi,
  watch: GitHubWatch,
  previous: Previous | null,
): Promise<Collected> {
  return STRATEGIES[watch.strategy](api, watch, previous);
}
