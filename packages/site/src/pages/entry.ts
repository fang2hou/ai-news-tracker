import { entryPath } from "@tracker/engine";
import type { Document, EngineStore, Entry, Reading } from "@tracker/engine";
import {
  displayHost,
  html,
  nothing,
  renderBlock,
  safeHref,
  tierBadge,
  timeDisplay,
} from "@tracker/ui";
import type { Html, TimeText } from "@tracker/ui";

import { absoluteTime, blockCopy, page, tierLabel } from "../context.ts";
import type { PageContext } from "../context.ts";

const DESCRIPTION_LIMIT = 200;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function clip(text: string, limit: number): string {
  const parts = Array.from(graphemes.segment(text), (part) => part.segment);
  return parts.length <= limit
    ? text
    : `${parts
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`;
}

interface Listed {
  readonly entry: Entry;
  readonly reading: Reading;
  readonly document: Document;
}

/** The entry with its current document, or null when it is not on the timeline. */
export async function findListed(store: EngineStore, id: string): Promise<Listed | null> {
  const entry = await store.getEntry(id);
  if (entry === null || entry.listedAt === null || entry.readingId === null) return null;
  const reading = await store.getReading(entry.readingId);
  if (reading === null || reading.document === null) return null;
  return { entry, reading, document: reading.document };
}

function metaItem(term: string, value: Html): Html {
  return html`<div>
    <dt>${term}</dt>
    <dd>${value}</dd>
  </div>`;
}

function sourceLink(name: string, href: string | null): Html {
  if (href === null) return nothing;
  return html`<li>
    <a class="source-link" href="${href}" rel="noopener noreferrer"
      ><span class="source-name">${name}</span
      ><span class="source-host">${displayHost(href)}</span></a
    >
  </li>`;
}

export function entryPage(ctx: PageContext, { entry, reading, document }: Listed): Html {
  const label = ctx.pack.label.bind(ctx.pack);
  const publishedAt = entry.publishedAt ?? entry.listedAt;
  const published: TimeText | null = publishedAt === null ? null : absoluteTime(ctx, publishedAt);
  // A later revision is a rewrite of the document; the first reading is the published one.
  const updated: TimeText | null =
    reading.revision > 1 ? absoluteTime(ctx, reading.createdAt) : null;
  const source = safeHref(document.links.source) ?? safeHref(entry.url);
  const discussion = safeHref(document.links.discussion);
  const tier = tierLabel(ctx, entry.tier);
  const copy = blockCopy(ctx);

  const meta = [
    published === null
      ? nothing
      : metaItem(label("site.entry.publishedAt"), timeDisplay(published)),
    updated === null ? nothing : metaItem(label("site.entry.updatedAt"), timeDisplay(updated)),
    document.attribution === undefined
      ? nothing
      : metaItem(label("site.entry.attribution"), html`${document.attribution}`),
  ];
  const links =
    source === null && discussion === null
      ? nothing
      : html`<aside class="sources" aria-labelledby="sources-heading">
          <h2 id="sources-heading">${label("site.entry.links")}</h2>
          <ul>
            ${sourceLink(label("site.entry.readOriginal"), source)}
            ${sourceLink(label("site.entry.openDiscussion"), discussion)}
          </ul>
        </aside>`;

  return page(ctx, {
    title: `${document.headline} · ${label("site.name")}`,
    description: clip(document.summary, DESCRIPTION_LIMIT),
    path: entryPath(entry.id),
    section: null,
    openGraph: {
      type: "article",
      title: document.headline,
      description: clip(document.summary, DESCRIPTION_LIMIT),
      ...(published === null ? {} : { publishedTime: published.iso }),
      ...(updated === null ? {} : { modifiedTime: updated.iso }),
    },
    main: html`<article class="entry">
      <a class="back" href="/">${label("site.entry.back")}</a>
      <header class="entry-head">
        ${tier === null ? nothing : tierBadge(tier)}
        <h1>${document.headline}</h1>
        <dl class="entry-meta">${meta}</dl>
      </header>
      <div class="entry-body">
        <div class="entry-main">
          <section class="insight" aria-labelledby="insight-heading">
            <h2 id="insight-heading">${label("site.entry.summary")}</h2>
            <p>${document.summary}</p>
          </section>
          ${document.blocks.map((block) => renderBlock(block, copy))}
        </div>
        ${links}
      </div>
    </article>`,
  });
}
