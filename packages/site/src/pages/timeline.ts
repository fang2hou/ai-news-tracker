import type { EngineStore, Entry, Reading } from "@tracker/engine";
import { entryCard, html, nothing } from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { page, relativeTime, tierLabel } from "../context.ts";
import type { PageContext } from "../context.ts";

export const PAGE_SIZE = 20;

export function entryPath(id: string): string {
  return `/e/${id}`;
}

function timelinePath(cursor: string | undefined): string {
  return cursor === undefined ? "/" : `/?cursor=${encodeURIComponent(cursor)}`;
}

function card(ctx: PageContext, entry: Entry, reading: Reading | null, featured: boolean): Html {
  const document = reading?.document ?? null;
  const at = entry.publishedAt ?? entry.listedAt;
  return entryCard({
    href: entryPath(entry.id),
    headline: document?.headline ?? entry.title,
    summary: document?.summary ?? null,
    tier: tierLabel(ctx, entry.tier),
    time: at === null ? null : relativeTime(ctx, at),
    featured,
  });
}

/** The newest listed entries, or the page after `cursor`. */
export async function timelinePage(
  ctx: PageContext,
  store: EngineStore,
  cursor: string | undefined,
): Promise<Html> {
  const { entries, cursor: next } = await store.listTimeline({
    limit: PAGE_SIZE,
    ...(cursor === undefined ? {} : { cursor }),
  });
  const readings = await Promise.all(
    entries.map((entry) =>
      entry.readingId === null ? Promise.resolve(null) : store.getReading(entry.readingId),
    ),
  );
  const first = cursor === undefined;
  const items = entries.map((entry, index) => {
    const featured = first && index === 0;
    return html`<li${featured ? html` class="lead"` : nothing}>
      ${card(ctx, entry, readings[index] ?? null, featured)}
    </li>`;
  });
  const label = ctx.pack.label.bind(ctx.pack);
  const pager =
    first && next === null
      ? nothing
      : html`<div class="pager">
          ${first ? nothing : html`<a class="button" href="/">${label("site.timeline.newest")}</a>`}
          ${
            next === null
              ? nothing
              : html`<a class="button" href="${timelinePath(next)}" rel="next"
                  >${label("site.timeline.loadMore")}</a
                >`
          }
        </div>`;
  const siteName = label("site.name");
  const tagline = label("site.tagline");
  return page(ctx, {
    title: first ? siteName : `${label("site.nav.timeline")} · ${siteName}`,
    description: tagline,
    path: timelinePath(cursor),
    section: "timeline",
    openGraph: { type: "website", title: siteName, description: tagline },
    main: html`<div class="page-head">
        <h1>${label("site.nav.timeline")}</h1>
        <p class="lede">${tagline}</p>
      </div>
      ${
        entries.length === 0
          ? html`<p class="empty">${label("site.timeline.empty")}</p>`
          : html`<ol class="timeline">
              ${items}
            </ol>`
      }
      ${pager}`,
  });
}
