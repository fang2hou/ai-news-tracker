import { iconPathSchema, slugSchema } from "@tracker/engine";
import type { Origin } from "@tracker/engine";
import { AppError, isAppError, parse, publicLink } from "@tracker/kernel";
import { z } from "zod";

import { PARSER_NAMES } from "./parsers/index.ts";
import type { ParserName } from "./parsers/index.ts";

const pageUrl = z
  .string()
  .refine((value) => value.startsWith("https://") && publicLink(value) === value, {
    error: "must be a public https address without a fragment",
  });

const pageWatchSchema = z.strictObject({
  kind: z.literal("page"),
  id: slugSchema,
  label: z.string().trim().min(1).max(100),
  pageUrl,
  fetchUrl: pageUrl,
  // Named `##` surfaces to follow when the page groups releases by product surface. Empty
  // follows every surface on the page.
  surfaces: z.array(z.string().trim().min(1).max(100)).max(20),
  parser: z.enum(PARSER_NAMES),
  icon: iconPathSchema.nullable(),
});

export const GITHUB_STRATEGIES = ["releases", "tags", "changelog"] as const;
export type GitHubStrategy = (typeof GITHUB_STRATEGIES)[number];

const githubWatchSchema = z.strictObject({
  kind: z.literal("github"),
  // `owner/name`, in lower case: GitHub treats both case-insensitively.
  repo: z
    .string()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,38})\/[a-z0-9._-]{1,100}$/u)
    .refine((repo) => !/\/\.{1,2}$/u.test(repo), { error: "is not a repository name" }),
  label: z.string().trim().min(1).max(100),
  strategy: z.enum(GITHUB_STRATEGIES),
  prereleases: z.boolean(),
  // Only releases whose tag starts with this count; empty counts every tag.
  tagPrefix: z
    .string()
    .max(64)
    .regex(/^[\w.-]*$/u),
  // A path inside the repository, used by the `tags` and `changelog` strategies.
  changelogPath: z
    .string()
    .max(255)
    .regex(/^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/u),
  icon: iconPathSchema.nullable(),
});

export type PageWatch = z.infer<typeof pageWatchSchema>;
export type GitHubWatch = z.infer<typeof githubWatchSchema>;
export type Watch = PageWatch | GitHubWatch;

export interface PageOptions {
  // The product name readers know, used in titles: "Claude Code".
  readonly label: string;
  // The page a reader opens. Every entry links here.
  readonly pageUrl: string;
  // Where the poll reads the page, when it serves a lighter twin (a `.md` copy). Defaults to
  // `pageUrl`.
  readonly fetchUrl?: string;
  readonly surfaces?: readonly string[];
  readonly parser?: ParserName;
  // The product's icon: a path on the reader site, such as `/assets/icons/claude.svg`. Unset
  // shows the generic tile.
  readonly icon?: string;
}

/** One watched changelog page. `id` names the product and becomes its entries' tag. */
export function page(id: string, options: PageOptions): PageWatch {
  return {
    kind: "page",
    id,
    label: options.label,
    pageUrl: options.pageUrl,
    fetchUrl: options.fetchUrl ?? options.pageUrl,
    surfaces: [...(options.surfaces ?? [])],
    parser: options.parser ?? "markdown",
    icon: options.icon ?? null,
  };
}

export interface GitHubOptions {
  // The product name readers know, used in titles. Defaults to the repository's name.
  readonly label?: string;
  // `releases` (default): GitHub Releases; with none at all, tags with the changelog file, and
  // with no tags either, the changelog file. `tags`: tags, each with its section of the
  // changelog file. `changelog`: the versions in the changelog file.
  readonly strategy?: GitHubStrategy;
  // Whether prereleases count as releases. Defaults to no.
  readonly prereleases?: boolean;
  // Only releases whose tag starts with this count, for a repository that also publishes other
  // components' releases (`process-daemon-v0.6.1`) next to the product's (`v2.5.1`). Only the
  // `releases` strategy reads it. Defaults to every tag.
  readonly tagPrefix?: string;
  // The changelog file for the `tags` and `changelog` strategies. Defaults to `CHANGELOG.md`.
  readonly changelogPath?: string;
  // The project's icon: a path on the reader site. Unset shows the generic tile.
  readonly icon?: string;
}

/** One watched GitHub repository, as `owner/name`. Its lower-case name becomes the entries' tag. */
export function github(repo: string, options: GitHubOptions = {}): GitHubWatch {
  return {
    kind: "github",
    repo: repo.trim().toLowerCase(),
    label: options.label ?? repo.slice(repo.indexOf("/") + 1),
    strategy: options.strategy ?? "releases",
    prereleases: options.prereleases ?? false,
    tagPrefix: options.tagPrefix ?? "",
    changelogPath: options.changelogPath ?? "CHANGELOG.md",
    icon: options.icon ?? null,
  };
}

export interface ChangelogOptions {
  readonly watch: readonly Watch[];
  readonly pollEveryMinutes?: number;
  // How long after its release date a release still counts as news.
  readonly freshHours?: number;
  // How many characters of a known release's notes must change before it is read again.
  readonly minRevisionChars?: number;
  // How many days back a dated page is searched for entries published late.
  readonly dateWindowDays?: number;
  // The name of the secret that holds a GitHub token. Without one, GitHub is read without
  // authentication, under a much lower rate limit.
  readonly githubTokenSecret?: string;
}

const configSchema = z
  .strictObject({
    watch: z
      .array(z.discriminatedUnion("kind", [pageWatchSchema, githubWatchSchema]))
      .min(1)
      .max(100),
    pollEveryMinutes: z.number().int().min(5).max(1440).default(30),
    // A documentation changelog may go several days between versions, and the newest version on
    // the page is still the newest there is, so the window is a week rather than a day.
    freshHours: z
      .number()
      .positive()
      .max(24 * 90)
      .default(168),
    minRevisionChars: z.number().int().positive().default(200),
    // How many days back a dated page is searched for entries published late.
    dateWindowDays: z.number().int().min(1).max(90).default(14),
    githubTokenSecret: z.string().min(1).optional(),
  })
  .refine(
    (config) =>
      config.watch.every(
        (watch) =>
          watch.kind !== "github" || watch.tagPrefix === "" || watch.strategy === "releases",
      ),
    { error: "a tag prefix applies to the releases strategy only", path: ["watch"] },
  )
  .refine(
    (config) => {
      const names = config.watch.map((watch) => `${watch.kind}:${watchName(watch)}`);
      return new Set(names).size === names.length;
    },
    { error: "every watched product and repository is listed once", path: ["watch"] },
  );

export type ChangelogConfig = z.infer<typeof configSchema>;

/** The name a watch goes by in logs, errors and state: a page's id, a repository's `owner/name`. */
export function watchName(watch: Watch): string {
  return watch.kind === "page" ? watch.id : watch.repo;
}

/** Where a watch's entries come from, as readers see it: a page's label, a repository's name. */
export function watchOrigin(watch: Watch): Origin {
  return { name: watch.kind === "page" ? watch.label : watch.repo, icon: watch.icon };
}

export function parseConfig(options: ChangelogOptions): ChangelogConfig {
  try {
    return parse(configSchema, options, "changelog source configuration");
  } catch (error) {
    if (!isAppError(error)) throw error;
    throw new AppError("invalid_config", error.message, {
      cause: error,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
  }
}
