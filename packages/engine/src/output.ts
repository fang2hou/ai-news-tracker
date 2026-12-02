import type { Logger } from "@tracker/kernel";
import { z } from "zod";

import type { Document } from "./document.ts";
import type { GuardedFetch, LocalePack, Secrets } from "./ports.ts";
import { slugSchema, tierSchema } from "./records.ts";
import type { Entry, Tier } from "./records.ts";
import type { Llm, LlmDeps, Source } from "./source.ts";

export interface OutputContext {
  now(): number;
  readonly locale: LocalePack;
  readonly fetch: GuardedFetch;
  readonly secrets: Secrets;
  readonly log: Logger;
}

export interface OutputMessage {
  readonly entry: Pick<Entry, "id" | "source" | "url" | "title" | "tags" | "publishedAt">;
  // Where the entry came from, as the reader site shows it. The icon is an absolute URL, or null
  // when the source has none.
  readonly origin: { readonly name: string; readonly iconUrl: string | null };
  readonly document: Document;
  readonly tier: Tier;
  readonly detailUrl: string;
}

export interface Output {
  readonly id: string;
  send(
    message: OutputMessage,
    ctx: OutputContext,
  ): Promise<{ readonly providerMessageId: string | null }>;
  notice?(
    notice: {
      readonly title: string;
      readonly body: string;
      readonly severity: "problem" | "recovered";
    },
    ctx: OutputContext,
  ): Promise<void>;
}

export interface QuietHours {
  // Wall-clock "HH:MM" in `timeZone`. The window may cross midnight.
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
}

export interface Route {
  readonly from: string;
  // When set, the entry must carry at least one.
  readonly tags?: readonly string[];
  readonly to: string;
  readonly minTier: Tier;
  readonly paceMinutes?: number;
  readonly quiet?: QuietHours;
  readonly expiresAfterHours: number;
  readonly dryRun?: boolean;
}

export interface Deployment {
  // A pack, not an id: the engine hands it to sources and outputs and may not import the packs.
  readonly locale: LocalePack;
  // Where the reader site is served, such as `https://news.example.com`. A path after the origin,
  // such as `https://example.org/news`, is the base the site is mounted under: its pages,
  // actions and links, and the links outputs send, all sit under it.
  readonly siteOrigin: string;
  // The IANA zone the reader site shows absolute times in.
  readonly timeZone: string;
  // Only a deployment may import the model client, so the engine calls this with the platform's
  // parts instead.
  readonly llm: (deps: LlmDeps) => Llm;
  // oxlint-disable-next-line typescript/no-explicit-any -- a list of sources with different Facts and Judgment has no other common type: decide() takes them as input
  readonly sources: readonly Source<any, any>[];
  readonly outputs: Readonly<Record<string, Output>>;
  readonly routes: readonly Route[];
  readonly maintainer?: Output;
}

const wallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

function isTimeZone(value: string): boolean {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}

export const quietHoursSchema = z
  .object({
    start: wallTime,
    end: wallTime,
    timeZone: z.string().refine(isTimeZone, { error: "unknown time zone" }),
  })
  .refine((quiet) => quiet.start !== quiet.end, {
    error: "start and end must differ",
    path: ["end"],
  }) satisfies z.ZodType<QuietHours>;

export const routeSchema = z.object({
  from: slugSchema,
  tags: z.array(z.string().min(1)).min(1).exactOptional(),
  to: slugSchema,
  minTier: tierSchema,
  paceMinutes: z.number().positive().exactOptional(),
  quiet: quietHoursSchema.exactOptional(),
  expiresAfterHours: z.number().positive(),
  dryRun: z.boolean().exactOptional(),
}) satisfies z.ZodType<Route>;
