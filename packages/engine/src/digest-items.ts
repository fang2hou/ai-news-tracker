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

async function delivered(store: EngineStore, entry: Entry): Promise<boolean> {
  const deliveries = await store.listDeliveries(entry.id);
  return deliveries.some((delivery) => delivery.state === "sent" && !delivery.dryRun);
}

/** Every entry listed in the window that has a document, newest first: a digest's input. */
export async function digestItems(
  store: EngineStore,
  window: IssueWindow,
  log: Logger,
): Promise<DigestItem[]> {
  const items: DigestItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < WINDOW_PAGES; page += 1) {
    const batch = await store.listTimeline({
      limit: WINDOW_PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const entry of batch.entries) {
      const at = entry.listedAt ?? 0;
      if (at < window.windowStart) return items;
      if (at >= window.windowEnd || entry.readingId === null) continue;
      const reading = await store.getReading(entry.readingId);
      if (reading?.document === null || reading === null) continue;
      items.push({
        entry,
        document: reading.document,
        evidenceRef: reading.evidenceRef,
        delivered: await delivered(store, entry),
      });
    }
    if (batch.cursor === null) return items;
    cursor = batch.cursor;
  }
  log.warn("engine.digest.window_cut", { pages: WINDOW_PAGES, items: items.length });
  return items;
}

/** A writer's body, checked: it fits the schema and links only entries of its input. */
export function issueBody(body: unknown, items: readonly DigestItem[]): DigestBody {
  const parsed = parse(digestBodySchema, body, "digest body");
  const known = new Set(items.map((item) => item.entry.id));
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
