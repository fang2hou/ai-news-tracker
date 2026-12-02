import { entryPath, promotedBy, releaseAt, routeId } from "@tracker/engine";
import type {
  Delivery,
  Document,
  EngineStore,
  Entry,
  ExplainRow,
  Reading,
  Route,
  Source,
  Verdict,
} from "@tracker/engine";
import { formatClock, formatMoment } from "@tracker/locale";
import {
  bellIcon,
  html,
  nothing,
  originMark,
  prose,
  proseText,
  readButton,
  renderBlock,
  safeHref,
  signal,
} from "@tracker/ui";
import type { Html } from "@tracker/ui";

import { blockCopy, page } from "../context.ts";
import type { PageContext } from "../context.ts";
import { calendarDay } from "./timeline.ts";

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

// oxlint-disable-next-line typescript/no-explicit-any -- sources with different Facts and Judgment share no other type; the entry page calls only `explain`
type AnySource = Source<any, any>;

export interface EntryDeps {
  readonly store: EngineStore;
  readonly sources: readonly AnySource[];
  readonly routes: readonly Route[];
}

export interface Listed {
  readonly entry: Entry;
  readonly reading: Reading;
  readonly document: Document;
  readonly verdicts: readonly Verdict[];
  readonly deliveries: readonly Delivery[];
}

/** The entry with its current document, verdicts and deliveries, or null when it is not listed. */
export async function findListed(store: EngineStore, id: string): Promise<Listed | null> {
  const entry = await store.getEntry(id);
  if (entry === null || entry.listedAt === null || entry.readingId === null) return null;
  const [reading, verdicts, deliveries] = await Promise.all([
    store.getReading(entry.readingId),
    store.listVerdicts(entry.id),
    store.listDeliveries(entry.id),
  ]);
  if (reading === null || reading.document === null) return null;
  return { entry, reading, document: reading.document, verdicts, deliveries };
}

/**
 * The verdict that placed the entry where it is: the latest whose outcome and tier are the
 * entry's. Every reading appends a verdict, and an outcome only moves up, so the last verdict
 * can stand below the entry.
 */
export function placingVerdict(entry: Entry, verdicts: readonly Verdict[]): Verdict | null {
  return (
    verdicts.findLast(
      (verdict) => verdict.outcome === entry.outcome && verdict.tier === entry.tier,
    ) ?? null
  );
}

export type NotificationState = "sent" | "dryRun" | "held" | "waiting" | "belowFloor" | "none";

export interface Notification {
  readonly state: NotificationState;
  // When it was sent, or when a held one may go out.
  readonly at: number | null;
}

const PRECEDENCE: readonly NotificationState[] = [
  "sent",
  "dryRun",
  "held",
  "waiting",
  "belowFloor",
  "none",
];

function notificationOf(delivery: Delivery, routes: readonly Route[], now: number): Notification {
  switch (delivery.state) {
    case "sent":
      return delivery.dryRun
        ? { state: "dryRun", at: null }
        : { state: "sent", at: delivery.updatedAt };
    case "pending":
    case "sending": {
      const route = routes.find((one) => routeId(one) === delivery.route);
      const release = releaseAt(now, route?.quiet);
      return release > now ? { state: "held", at: release } : { state: "waiting", at: null };
    }
    case "skipped":
      return {
        state: delivery.skippedReason === "below_tier" ? "belowFloor" : "none",
        at: null,
      };
    // Final without a confirmed send, or an outcome nobody can know: nothing reached a reader.
    case "unknown":
    case "failed":
    case "expired":
      return { state: "none", at: null };
    default: {
      const unhandled: never = delivery.state;
      return unhandled;
    }
  }
}

/**
 * What became of the entry's notification, from its deliveries: the most advanced state over
 * every route, with the time it was sent or will be released.
 */
export function notificationState(
  deliveries: readonly Delivery[],
  routes: readonly Route[],
  now: number,
): Notification {
  const all = deliveries.map((delivery) => notificationOf(delivery, routes, now));
  for (const state of PRECEDENCE) {
    const found = all.filter((one) => one.state === state);
    if (found.length > 0) {
      const times = found.flatMap((one) => (one.at === null ? [] : [one.at]));
      return { state, at: times.length === 0 ? null : Math.min(...times) };
    }
  }
  return { state: "none", at: null };
}

// A source's row text can carry the model's own words, with code in them.
const shown = (value: Html | string): Html | string =>
  typeof value === "string" ? prose(value) : value;

function reasonRow(label: string, value: Html | string, icon: Html = nothing): Html {
  return html`<div class="why-row">
    <dt>${label}</dt>
    <dd>${icon}<span>${shown(value)}</span></dd>
  </div>`;
}

// A score drawn as segments, as many lit as the score, with its text for assistive technology.
function meterRow(row: ExplainRow & { readonly meter: { value: number; max: number } }): Html {
  const segments = Array.from(
    { length: row.meter.max },
    (_, at) => html`<i${at < row.meter.value ? html` class="on"` : nothing}></i>`,
  );
  return html`<div class="why-row">
    <dt>${row.label}</dt>
    <dd>
      <span class="meter" aria-hidden="true">${segments}</span
      ><span class="visually-hidden">${prose(row.value)}</span>
    </dd>
  </div>`;
}

function explainRow(row: ExplainRow): Html {
  const { meter } = row;
  return meter !== undefined && Number.isInteger(meter.value) && meter.max > 0 && meter.max <= 10
    ? meterRow({ ...row, meter })
    : reasonRow(row.label, row.value);
}

// The time alone when it is today, as the reasons show it; the date and time otherwise.
function moment(ctx: PageContext, at: number, clockToday: boolean): Html {
  const text =
    clockToday && calendarDay(at, ctx.timeZone) === calendarDay(ctx.now, ctx.timeZone)
      ? formatClock(ctx.pack.id, at, ctx.timeZone)
      : formatMoment(ctx.pack.id, at, ctx.timeZone, ctx.now);
  return html`<time datetime="${new Date(at).toISOString()}">${text}</time>`;
}

function why(ctx: PageContext, deps: EntryDeps, listed: Listed): Html {
  const label = ctx.pack.label.bind(ctx.pack);
  const { entry } = listed;
  const placing = placingVerdict(entry, listed.verdicts);
  const source = deps.sources.find((one) => one.id === entry.source);
  // A promoted entry stands where someone put it. The source explains its own latest verdict,
  // and the site names who promoted it.
  const promoter = placing === null ? null : promotedBy(placing);
  const verdict =
    promoter === null
      ? placing
      : (listed.verdicts.findLast((one) => one.rule.id === source?.rule.id) ?? null);
  let explained: readonly ExplainRow[] = [];
  if (verdict !== null && source?.explain !== undefined) {
    explained = source.explain({ verdict, locale: ctx.pack });
  }
  if (promoter !== null) {
    explained = [...explained, { label: label("site.entry.promotedBy"), value: promoter.name }];
  }
  const notification = notificationState(listed.deliveries, deps.routes, ctx.now);
  const timeLabel =
    notification.state === "held" ? label("site.entry.sendsAt") : label("site.entry.sentAt");
  // Open as served, which a wide screen keeps; the page's script closes it on a narrow one before
  // it is first drawn.
  return html`<details class="why" open>
    <summary><h2 id="why-title">${label("site.entry.why")}</h2></summary>
    <dl>
      ${
        entry.tier === null
          ? nothing
          : reasonRow(label("site.entry.tier"), label(`site.tier.${entry.tier}`))
      }
      ${explained.map(explainRow)}
      ${reasonRow(
        label("site.entry.notification"),
        label(`site.notify.${notification.state}`),
        bellIcon,
      )}
      ${notification.at === null ? nothing : reasonRow(timeLabel, moment(ctx, notification.at, true))}
    </dl>
  </details>`;
}

export function entryPage(ctx: PageContext, deps: EntryDeps, listed: Listed): Html {
  const label = ctx.pack.label.bind(ctx.pack);
  const { entry, document } = listed;
  const publishedAt = entry.publishedAt ?? entry.listedAt;
  const original = safeHref(document.links.source) ?? safeHref(entry.url);
  const discussion = safeHref(document.links.discussion);
  const copy = blockCopy(ctx);
  const [before = "", after = ""] = label("site.entry.published", { time: "\u0000" }).split(
    "\u0000",
  );
  const description = clip(proseText(document.summary), DESCRIPTION_LIMIT);
  return page(ctx, {
    title: `${proseText(document.headline)} · ${label("site.name")}`,
    description,
    path: entryPath(entry.id),
    // An entry is read from the timeline, so the timeline stays the current place.
    section: "/",
    openGraph: {
      type: "article",
      title: proseText(document.headline),
      description,
      ...(publishedAt === null ? {} : { publishedTime: new Date(publishedAt).toISOString() }),
      ...(listed.reading.revision > 1
        ? { modifiedTime: new Date(listed.reading.createdAt).toISOString() }
        : {}),
    },
    main: html`<article class="entry">
      <p class="edge-label on-gold">
        ${
          entry.tier === null
            ? nothing
            : html`<span class="tier tier-${String(entry.tier)}"
                >${signal(entry.tier)}<span class="tier-label"
                  >${label(`site.tier.${entry.tier}`)}</span
                ></span
              >`
        }
        ${originMark(entry.origin)}
        ${entry.figure === null ? nothing : html`<span class="edge-figure latin">${entry.figure}</span>`}
      </p>
      <div class="entry-grid">
        <header class="entry-head">
          <h1 class="entry-title">${prose(document.headline)}</h1>
          ${
            publishedAt === null
              ? nothing
              : html`<p class="entry-time">${before}${moment(ctx, publishedAt, false)}${after}</p>`
          }
          ${
            document.attribution === undefined
              ? nothing
              : html`<p class="entry-attribution">${document.attribution}</p>`
          }
        </header>
        <aside class="entry-rail">
          ${
            original === null && discussion === null
              ? nothing
              : html`<p class="read-actions rail-actions">
                  ${readButton(original, label("site.entry.readOriginal"), "original-strong") ?? nothing}
                  ${readButton(discussion, label("site.entry.openDiscussion"), "discussion") ?? nothing}
                </p>`
          }
          ${why(ctx, deps, listed)}
        </aside>
        <div class="entry-body">
          <section class="block block-summary" aria-labelledby="summary-title">
            <h2 id="summary-title">${label("site.entry.summary")}</h2>
            <p class="entry-summary">${prose(document.summary)}</p>
          </section>
          ${document.blocks.map((block) => renderBlock(block, copy))}
        </div>
      </div>
    </article>`,
  });
}
