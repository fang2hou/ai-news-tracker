import { entryPath } from "@tracker/engine";
import type { Document, EngineStore, Entry, PanelBody, Reading, Source } from "@tracker/engine";
import { formatClock, formatDay } from "@tracker/locale";
import {
  codeRanges,
  embedSafeHtml,
  html,
  nothing,
  originMark,
  pillLink,
  prose,
  proseSlice,
  readButton,
  safeHref,
  signal,
  sparkline,
  tierMark,
} from "@tracker/ui";
import type { Html, SparklineText } from "@tracker/ui";

import { page, tierLabel } from "../context.ts";
import type { PageContext } from "../context.ts";
import { sourcePageContext } from "./source.ts";
import type { PageDeps } from "./source.ts";

export const PAGE_SIZE = 20;

const DAY = 24 * 3_600_000;
// The hero is chosen from today's entries and the last day's, read newest first in pages of
// this size, at most this many pages.
const HERO_SCAN_SIZE = 50;
const HERO_SCAN_PAGES = 4;
// Marks the end of the list. A step back to a page down the list is revealed only once the list
// is parsed, so the browser has restored the scroll before the filters are placed and the page is
// captured.
const STREAM_END = "stream-end";
// A pulse this high draws its line in the strong gold.
const STRONG_PULSE = 80;

// oxlint-disable-next-line typescript/no-explicit-any -- sources with different Facts and Judgment share no other type; the timeline reads only their ids, titles and panels
type AnySource = Source<any, any>;

export interface TimelineDeps {
  readonly store: EngineStore;
  readonly sources: readonly AnySource[];
  // Null when the site has no state reader, and so no source can render a panel.
  readonly pageDeps: PageDeps | null;
}

export interface TimelineQuery {
  readonly cursor?: string;
  // A source id the caller checked against the deployment's sources.
  readonly source?: string;
}

interface Item {
  readonly entry: Entry;
  readonly reading: Reading | null;
}

function timelinePath(query: TimelineQuery): string {
  const params = new URLSearchParams();
  if (query.source !== undefined) params.set("source", query.source);
  if (query.cursor !== undefined) params.set("cursor", query.cursor);
  const search = params.toString();
  return search === "" ? "/" : `/?${search}`;
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar day of `at` in `timeZone`, as YYYY-MM-DD. */
export function calendarDay(at: number, timeZone: string): string {
  let format = dayFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormats.set(timeZone, format);
  }
  return format.format(at);
}

const sentences = new Map<string, Intl.Segmenter>();

// Where the first sentence of a text lies, as its start and end, which a code span never crosses.
function sentenceWindow(locale: string, text: string): readonly [number, number] {
  let segmenter = sentences.get(locale);
  if (segmenter === undefined) {
    segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
    sentences.set(locale, segmenter);
  }
  const spans = codeRanges(text);
  let end = 0;
  for (const { segment } of segmenter.segment(text)) {
    end += segment.length;
    const inside = spans.some((span) => span.start < end && end < span.end);
    if (!inside && text.slice(0, end).trim() !== "") return trimmed(text, end);
  }
  return trimmed(text, text.length);
}

function trimmed(text: string, end: number): readonly [number, number] {
  const head = text.slice(0, end);
  const start = head.length - head.trimStart().length;
  return [start, start + head.trim().length];
}

/** The text up to the end of its first sentence, which a code span never ends. */
export function firstSentence(locale: string, text: string): string {
  const [start, end] = sentenceWindow(locale, text);
  return text.slice(start, end);
}

/** The first sentence set as prose, with the code spans of the whole text, not of the cut. */
export function firstSentenceProse(locale: string, text: string): Html {
  const [start, end] = sentenceWindow(locale, text);
  return proseSlice(text, start, end);
}

async function withReadings(store: EngineStore, entries: readonly Entry[]): Promise<Item[]> {
  return Promise.all(
    entries.map(async (entry) => ({
      entry,
      reading: entry.readingId === null ? null : await store.getReading(entry.readingId),
    })),
  );
}

/**
 * Today's must-read: the newest entry of the highest tier among today's entries in the
 * deployment's time zone; failing that, the newest tier-3 entry of the last 24 hours; failing
 * that, none. An entry without a tier is never the hero.
 */
async function pickHero(ctx: PageContext, store: EngineStore): Promise<Entry | null> {
  const today = calendarDay(ctx.now, ctx.timeZone);
  const since = ctx.now - DAY;
  const recent: Entry[] = [];
  let cursor: string | undefined;
  scan: for (let read = 0; read < HERO_SCAN_PAGES; read += 1) {
    const batch = await store.listTimeline({
      limit: HERO_SCAN_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const entry of batch.entries) {
      const at = entry.listedAt ?? 0;
      // Today began less than a day ago, so the last 24 hours hold all of it.
      if (at < since) break scan;
      recent.push(entry);
    }
    if (batch.cursor === null) break;
    cursor = batch.cursor;
  }
  const todays = recent.filter(
    (entry) => entry.tier !== null && calendarDay(entry.listedAt ?? 0, ctx.timeZone) === today,
  );
  const top = Math.max(0, ...todays.map((entry) => entry.tier ?? 0));
  return (
    todays.find((entry) => entry.tier === top) ??
    recent.find((entry) => entry.tier === 3 && (entry.listedAt ?? 0) >= since) ??
    null
  );
}

async function firstPanel(deps: TimelineDeps): Promise<PanelBody | null> {
  const { pageDeps } = deps;
  if (pageDeps === null) return null;
  for (const source of deps.sources) {
    const panel = source.panels?.timeline;
    if (panel === undefined) continue;
    try {
      // A panel renders on a page cached for everyone, so it never sees who is asking.
      const body = await panel.render(
        sourcePageContext(pageDeps, source.id, "panel:timeline", null),
      );
      if (body !== null) return body;
    } catch (error) {
      pageDeps.logger?.warn("site.panel_failed", {
        source: source.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return null;
}

function pulseText(ctx: PageContext): SparklineText {
  const label = ctx.pack.label.bind(ctx.pack);
  // The templates keep their placeholders for the line to fill.
  const keep = { first: "{first}", latest: "{latest}" };
  return {
    rising: label("site.pulse.rising", keep),
    steady: label("site.pulse.steady", keep),
    falling: label("site.pulse.falling", keep),
    single: label("site.pulse.single", { latest: "{latest}" }),
    empty: label("site.pulse.empty"),
  };
}

// The pulse's value with its localized label for assistive technology.
function pulseValue(ctx: PageContext, value: number): Html {
  const [before = "", after = ""] = ctx.pack
    .label("site.pulse.value", { value: "\u0000" })
    .split("\u0000");
  return html`<span class="pulse-value"
    >${before === "" ? nothing : html`<span class="visually-hidden">${before}</span>`}<span
      class="pulse-number latin"
      >${String(value)}</span
    >${after === "" ? nothing : html`<span class="visually-hidden">${after}</span>`}</span
  >`;
}

// Each source's pulse threshold, by source id.
type Thresholds = ReadonlyMap<string, number>;

function thresholdsOf(sources: readonly AnySource[]): Thresholds {
  return new Map(
    sources.flatMap((source) =>
      source.pulseThreshold === undefined ? [] : [[source.id, source.pulseThreshold] as const],
    ),
  );
}

// A pulse's whole scale, for a source that names a reference value on it: the rule then shows on
// every line, and the lines compare across rows and with the source's own pages.
const PULSE_SCALE = { min: 0, max: 100 } as const;

function metric(ctx: PageContext, entry: Entry, thresholds: Thresholds): Html {
  if (entry.pulse !== null) {
    const latest = Math.round(entry.pulse.values.at(-1) ?? 0);
    const threshold = thresholds.get(entry.source);
    return html`<span class="row-metric row-pulse"
      >${sparkline({
        values: entry.pulse.values,
        text: pulseText(ctx),
        format: (value) => String(Math.round(value)),
        width: 104,
        height: 32,
        tone: latest >= STRONG_PULSE ? "strong" : "normal",
        threshold,
        ...(threshold === undefined ? {} : { scale: PULSE_SCALE }),
      })}${pulseValue(ctx, latest)}</span
    >`;
  }
  if (entry.figure !== null) {
    return html`<span class="row-metric row-figure latin">${entry.figure}</span>`;
  }
  return nothing;
}

// A reading's headline may hold code; an entry's own title is the source's and is shown as it is.
function titleOf(document: Document | null, entry: Entry): Html | string {
  return document === null ? entry.title : prose(document.headline);
}

function row(ctx: PageContext, thresholds: Thresholds, { entry, reading }: Item): Html {
  const document = reading?.document ?? null;
  const at = entry.listedAt ?? 0;
  const href = ctx.sitePath(entryPath(entry.id));
  return html`<li class="row">
    <time class="row-time latin" datetime="${new Date(at).toISOString()}"
      >${formatClock(ctx.pack.id, at, ctx.timeZone)}</time
    >
    <span class="row-tier">${tierMark(tierLabel(ctx, entry.tier))}</span>
    <div class="row-text">
      <h3 class="row-title">
        <a class="row-link" href="${href}">${titleOf(document, entry)}</a>
      </h3>
      ${
        document === null
          ? nothing
          : html`<p class="row-summary">${firstSentenceProse(ctx.pack.id, document.summary)}</p>`
      }
    </div>
    <span class="row-origin">${originMark(entry.origin)}</span>
    ${metric(ctx, entry, thresholds)}
  </li>`;
}

function dayTitle(ctx: PageContext, day: string, at: number): string {
  if (day === calendarDay(ctx.now, ctx.timeZone)) return ctx.pack.label("site.timeline.today");
  if (day === calendarDay(ctx.now - DAY, ctx.timeZone)) {
    return ctx.pack.label("site.timeline.yesterday");
  }
  return formatDay(ctx.pack.id, at, ctx.timeZone);
}

function days(ctx: PageContext, thresholds: Thresholds, items: readonly Item[]): Html[] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const day = calendarDay(item.entry.listedAt ?? 0, ctx.timeZone);
    groups.set(day, [...(groups.get(day) ?? []), item]);
  }
  return [...groups].map(
    ([day, group]) =>
      html`<section class="day">
        <h2 class="day-title">${dayTitle(ctx, day, group[0]?.entry.listedAt ?? 0)}</h2>
        <ol class="rows">
          ${group.map((item) => row(ctx, thresholds, item))}
        </ol>
      </section>`,
  );
}

function hero(ctx: PageContext, { entry, reading }: Item): Html {
  const label = ctx.pack.label.bind(ctx.pack);
  const document = reading?.document ?? null;
  const original = safeHref(document?.links.source) ?? safeHref(entry.url);
  const source =
    entry.figure === null
      ? entry.origin
      : { ...entry.origin, name: `${entry.origin.name} ${entry.figure}` };
  return html`<article class="hero on-gold">
    <p class="hero-kicker">
      ${signal(entry.tier)}<span>${label("site.timeline.hero")}</span
      ><span class="hero-date">${formatDay(ctx.pack.id, ctx.now, ctx.timeZone)}</span>
    </p>
    <p class="hero-source">${originMark(source)}</p>
    <h2 class="hero-title">${titleOf(document, entry)}</h2>
    ${
      document === null
        ? nothing
        : html`<p class="hero-summary">${firstSentenceProse(ctx.pack.id, document.summary)}</p>`
    }
    <p class="hero-actions read-actions">
      ${readButton(ctx.sitePath(entryPath(entry.id)), label("site.timeline.readPoints"), "inside") ?? nothing}
      ${readButton(original, label("site.entry.readOriginal"), "original") ?? nothing}
    </p>
  </article>`;
}

function board(panel: PanelBody): Html {
  return html`<aside class="board" aria-labelledby="board-title">
    <h2 id="board-title" class="board-title">${panel.title}</h2>
    ${embedSafeHtml(panel.html)}
  </aside>`;
}

function filters(ctx: PageContext, deps: TimelineDeps, query: TimelineQuery): Html {
  const items = [
    { href: "/", label: ctx.pack.label("site.timeline.all"), current: query.source === undefined },
    ...deps.sources.map((source) => ({
      href: timelinePath({ source: source.id }),
      label: source.title[ctx.pack.id],
      current: query.source === source.id,
    })),
  ];
  return html`<nav class="filters" aria-label="${ctx.pack.label("site.timeline.filterLabel")}">
    <ul>
      ${items.map(
        (item) =>
          html`<li>
            <a
              class="filter"
              href="${ctx.sitePath(item.href)}"
              ${item.current ? html`aria-current="page"` : nothing}
              ><span class="filter-label">${item.label}</span></a
            >
          </li>`,
      )}
    </ul>
  </nav>`;
}

/**
 * The timeline: today's must-read and the first source panel that renders, on the first page;
 * then the newest listed entries, or the page after `cursor`, grouped by day in the
 * deployment's time zone, optionally only one source's. The hero never repeats in the list.
 */
export async function timelinePage(
  ctx: PageContext,
  deps: TimelineDeps,
  query: TimelineQuery,
): Promise<Html> {
  const { store } = deps;
  const first = query.cursor === undefined;
  const [listed, heroEntry, panel] = await Promise.all([
    store.listTimeline({
      limit: PAGE_SIZE,
      ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      ...(query.source === undefined ? {} : { source: query.source }),
    }),
    pickHero(ctx, store),
    first ? firstPanel(deps) : Promise.resolve(null),
  ]);
  const items = await withReadings(
    store,
    listed.entries.filter((entry) => entry.id !== heroEntry?.id),
  );
  const [heroItem] =
    first && heroEntry !== null ? await withReadings(store, [heroEntry]) : [undefined];
  const label = ctx.pack.label.bind(ctx.pack);
  const lead =
    heroItem === undefined && panel === null
      ? nothing
      : html`<section class="${heroItem === undefined ? "top top-panel" : "top"}">
          ${heroItem === undefined ? nothing : hero(ctx, heroItem)}
          ${panel === null ? nothing : board(panel)}
        </section>`;
  const pager =
    first && listed.cursor === null
      ? nothing
      : html`<p class="pager">
          ${
            first
              ? nothing
              : pillLink(
                  ctx.sitePath(
                    timelinePath(query.source === undefined ? {} : { source: query.source }),
                  ),
                  label("site.timeline.newest"),
                  "outline",
                )
          }
          ${
            listed.cursor === null
              ? nothing
              : html`<a
                  class="pill pill-outline pager-next"
                  href="${ctx.sitePath(timelinePath({ ...query, cursor: listed.cursor }))}"
                  rel="next"
                  >${label("site.timeline.loadMore")}</a
                >`
          }
        </p>`;
  const siteName = label("site.name");
  const tagline = label("site.tagline");
  return page(ctx, {
    title:
      first && query.source === undefined
        ? siteName
        : `${label("site.nav.timeline")} · ${siteName}`,
    description: tagline,
    path: timelinePath(query),
    section: "/",
    openGraph: { type: "website", title: siteName, description: tagline },
    main: html`<h1 class="visually-hidden">${label("site.nav.timeline")}</h1>
      ${lead}
      <div class="stream">
        ${filters(ctx, deps, query)}
        <div class="stream-body">
          ${
            items.length === 0
              ? html`<p class="empty">${label("site.timeline.empty")}</p>`
              : days(ctx, thresholdsOf(deps.sources), items)
          }
          ${pager}
        </div>
        <span id="${STREAM_END}" hidden></span>
      </div>`,
    renderAfter: STREAM_END,
  });
}
