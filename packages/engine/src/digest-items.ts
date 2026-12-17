import { AppError, parse } from "@tracker/kernel";
import type { Logger } from "@tracker/kernel";

import { digestBodySchema } from "./digest.ts";
import type { Digest, DigestBody, DigestItem, Issue, IssueMessage, IssueWindow } from "./digest.ts";
import type { Deployment } from "./output.ts";
import type { Entry } from "./records.ts";
import { entryUrl, issuePath, siteAddress, siteUrl } from "./site.ts";
import type { EngineStore } from "./store.ts";

const WINDOW_PAGE_SIZE = 100;
// A window is read newest first from the timeline; past this many pages it is cut short.
const WINDOW_PAGES = 50;

/**
 * Every entry listed in the window that has a document, newest first: a digest's input. Each page
 * of the timeline takes three store calls, its entries, their readings and their deliveries, so
 * the work stays small and bounded however busy the window was. `releases` tells whether a
 * source's entries are releases.
 */
export async function digestItems(
  store: EngineStore,
  window: IssueWindow,
  log: Logger,
  releases: (source: string) => boolean = () => false,
): Promise<DigestItem[]> {
  const items: DigestItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < WINDOW_PAGES; page += 1) {
    const batch = await store.listTimeline({
      limit: WINDOW_PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const inWindow = batch.entries.filter((entry) => {
      const at = entry.listedAt ?? 0;
      return at >= window.windowStart && at < window.windowEnd && entry.readingId !== null;
    });
    items.push(...(await documented(store, inWindow, releases)));
    const oldest = batch.entries.at(-1)?.listedAt ?? 0;
    if (batch.cursor === null || oldest < window.windowStart) return items;
    cursor = batch.cursor;
  }
  log.warn("engine.digest.window_cut", { pages: WINDOW_PAGES, items: items.length });
  return items;
}

async function documented(
  store: EngineStore,
  entries: readonly Entry[],
  releases: (source: string) => boolean,
): Promise<DigestItem[]> {
  if (entries.length === 0) return [];
  const readingIds = entries.flatMap((entry) =>
    entry.readingId === null ? [] : [entry.readingId],
  );
  const [readings, deliveries] = await Promise.all([
    store.getReadings(readingIds),
    store.listDeliveriesOf(entries.map((entry) => entry.id)),
  ]);
  const byId = new Map(readings.map((reading) => [reading.id, reading]));
  const sent = new Set(
    deliveries
      .filter((delivery) => delivery.state === "sent" && !delivery.dryRun)
      .map((delivery) => delivery.entryId),
  );
  return entries.flatMap((entry) => {
    const reading = entry.readingId === null ? undefined : byId.get(entry.readingId);
    if (reading?.document === null || reading === undefined) return [];
    return [
      {
        entry,
        document: reading.document,
        evidenceRef: reading.evidenceRef,
        delivered: sent.has(entry.id),
        release: releases(entry.source),
      },
    ];
  });
}

/** A writer's body, checked: it fits the schema and links only the entries in `known`. */
export function issueBody(body: unknown, known: ReadonlySet<string>): DigestBody {
  const parsed = parse(digestBodySchema, body, "digest body");
  const strays = parsed.sections
    .flatMap((section) => section.paragraphs.flatMap((paragraph) => paragraph.refs))
    .filter((ref) => !known.has(ref.entry));
  if (strays.length > 0) {
    throw new AppError("internal", "The issue links an entry outside its window", {
      details: { entries: strays.map((ref) => ref.entry) },
    });
  }
  return parsed;
}

/** A written issue as outputs send it: its text, with every link absolute on the site. */
export function issueMessage(
  deployment: Pick<Deployment, "siteOrigin" | "locale" | "timeZone">,
  digest: Digest,
  issue: Issue,
): IssueMessage {
  const body = issue.body;
  if (body === null) throw new AppError("internal", `The issue ${issue.id} has no body`);
  const { siteOrigin, locale, timeZone } = deployment;
  return {
    digest: { id: digest.id, title: digest.title[locale.id] },
    window: { key: issue.period, windowStart: issue.windowStart, windowEnd: issue.windowEnd },
    timeZone,
    headline: body.headline,
    lede: body.lede,
    sections: body.sections.map((section) => ({
      heading: section.heading,
      paragraphs: section.paragraphs.map((paragraph) => ({
        text: paragraph.text,
        links: paragraph.refs.map((ref) => ({
          label: ref.label,
          url: entryUrl(siteOrigin, ref.entry),
        })),
      })),
    })),
    url: siteUrl(siteAddress(siteOrigin), issuePath(digest.id, issue.period)),
  };
}
