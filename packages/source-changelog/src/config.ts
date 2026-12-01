import { slugSchema } from "@tracker/engine";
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
});

export type PageWatch = z.infer<typeof pageWatchSchema>;
export type Watch = PageWatch;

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
}

/** One watched changelog page. `id` names the product and becomes its entries' tag. */
export function page(id: string, options: PageOptions): Watch {
  return {
    kind: "page",
    id,
    label: options.label,
    pageUrl: options.pageUrl,
    fetchUrl: options.fetchUrl ?? options.pageUrl,
    surfaces: [...(options.surfaces ?? [])],
    parser: options.parser ?? "markdown",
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
}

const configSchema = z
  .strictObject({
    watch: z.array(pageWatchSchema).min(1).max(50),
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
  })
  .refine((config) => new Set(config.watch.map((watch) => watch.id)).size === config.watch.length, {
    error: "every watched product needs its own id",
    path: ["watch"],
  });

export type ChangelogConfig = z.infer<typeof configSchema>;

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
