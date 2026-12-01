import type { Logger } from "@tracker/kernel";
import { z } from "zod";

import type { Document } from "./document.ts";
import type { GuardedFetch, LocaleId, LocalePack, Secrets } from "./ports.ts";
import { slugSchema, tierSchema } from "./records.ts";
import type { Entry, Tier } from "./records.ts";
import type { Source } from "./source.ts";

export interface OutputContext {
  now(): number;
  readonly locale: LocalePack;
  readonly fetch: GuardedFetch;
  readonly secrets: Secrets;
  readonly log: Logger;
}

export interface OutputMessage {
  readonly entry: Pick<Entry, "id" | "source" | "url" | "title" | "tags" | "publishedAt">;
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

export interface ModelTarget {
  readonly provider: string;
  readonly model: string;
}

export interface Deployment {
  readonly locale: LocaleId;
  readonly siteOrigin: string;
  readonly models: { readonly deep: readonly ModelTarget[]; readonly fast: readonly ModelTarget[] };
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
