import { entryPath } from "@tracker/engine";
import type { Delivery, Entry, PageBody, PageContext, SourcePage } from "@tracker/engine";
import { parse } from "@tracker/kernel";
import { formatCount, formatDateTime, formatMoment, formatRelativeTime } from "@tracker/locale";
import {
  badge,
  dataTable,
  edgeTitle,
  flameIcon,
  html,
  messageSquareIcon,
  nothing,
  notice,
  pillLink,
  readButton,
  sparkline,
  timeDisplay,
  toSafeHtml,
  trendingUpIcon,
} from "@tracker/ui";
import type { BadgeTone, Html } from "@tracker/ui";

import type { HnConfig } from "../config.ts";
import { SKIP_REASONS, TREND_LABELS } from "../labels.ts";
import type { NotificationState, TimelineState, TrendColumn, TrendLabels } from "../labels.ts";
import { burstFloor, levelFloor } from "../scoring.ts";
import { BOARD_KEY, META, boardSchema } from "../state.ts";
import type { Board } from "../state.ts";

const MINUTE = 60_000;

// Entry lookups in flight at once. A render reads the board once, then at most one entry and
// one delivery list per qualified story on it and per story that left it.
const LOOKUPS_IN_FLIGHT = 10;
// A change of heat this small, from the first point of the line to the latest, reads as steady.
const STEADY_HEAT = 5;
// The board shows this many stories until the reader asks for the rest.
const SHOWN = 8;
// Heat from which a story's title is set bold.
const WARM = 60;
// Heat from which a story's line is drawn in the strong gold.
const HOT = 80;

type Story = Board["stories"][number];
type Left = Board["left"][number];

interface Row<S extends Story | Left = Story> {
  readonly story: S;
  readonly entry: Entry | null;
  readonly deliveries: readonly Delivery[];
}

const COLUMNS: readonly {
  readonly key: TrendColumn;
  readonly numeric?: boolean;
  readonly lead?: boolean;
  readonly center?: boolean;
}[] = [
  { key: "rank", numeric: true },
  { key: "story", lead: true },
  { key: "heat" },
  { key: "qualified", center: true },
  { key: "timeline", center: true },
  { key: "notification", center: true },
];

// `template` with `{name}` replaced by markup, so the markup can sit where each locale puts it.
function fill(template: string, name: string, value: Html): Html {
  const [before = "", ...rest] = template.split(`{${name}}`);
  return html`${before}${value}${rest.join("")}`;
}

function timeline(entry: Entry | null): TimelineState {
  if (entry === null) return "none";
  if (entry.listedAt !== null) return "listed";
  switch (entry.status) {
    case "queued":
    case "reading":
      return "reading";
    case "discarded":
      return "discarded";
    case "failed":
      return "failed";
    default:
      return "none";
  }
}

// Only what the row proves: a `sent` row without a provider message id shows that the output
// accepted the message, not that it was posted.
function notification(delivery: Delivery): NotificationState {
  switch (delivery.state) {
    case "sent":
      if (delivery.dryRun) return "dryRun";
      return delivery.providerMessageId === null ? "accepted" : "posted";
    case "pending":
    case "sending":
    case "unknown":
    case "failed":
    case "expired":
    case "skipped":
      return delivery.state;
    default: {
      const unhandled: never = delivery.state;
      return unhandled;
    }
  }
}

// `strong` is a state the story reached, `neutral` one it is in, `muted` a plain dash or word.
const NOTIFICATION_TONE: Readonly<Record<NotificationState, BadgeTone>> = {
  none: "muted",
  pending: "neutral",
  sending: "neutral",
  dryRun: "neutral",
  posted: "strong",
  accepted: "neutral",
  unknown: "alert",
  failed: "alert",
  expired: "neutral",
  skipped: "neutral",
};

const TIMELINE_TONE: Readonly<Record<TimelineState, BadgeTone>> = {
  listed: "strong",
  reading: "neutral",
  discarded: "neutral",
  failed: "alert",
  none: "muted",
};

function skipReason(labels: TrendLabels, reason: string | null): string {
  const known = SKIP_REASONS.find((one) => one === reason);
  return known === undefined ? (reason ?? "") : labels.skipReasons[known];
}

function deliveryStatus(labels: TrendLabels, delivery: Delivery, named: boolean): Html {
  const state = notification(delivery);
  const text =
    state === "skipped"
      ? labels.notification.skipped.replace("{reason}", skipReason(labels, delivery.skippedReason))
      : labels.notification[state];
  const output = named ? html`<code>${delivery.output}</code> ` : nothing;
  const error =
    state === "failed" && delivery.lastErrorCode !== null
      ? html`<span class="cell-note"
          >${labels.errorCode} <code>${delivery.lastErrorCode}</code></span
        >`
      : nothing;
  return html`<li>${output}${badge(text, NOTIFICATION_TONE[state])}${error}</li>`;
}

function notificationCell(labels: TrendLabels, deliveries: readonly Delivery[]): Html {
  if (deliveries.length === 0) return badge(labels.notification.none, NOTIFICATION_TONE.none);
  const named = deliveries.length > 1;
  return html`<ul class="cell-list">
    ${deliveries.map((delivery) => deliveryStatus(labels, delivery, named))}
  </ul>`;
}

// What became of the story on the timeline. Only a state: an opened story links to its entry.
function timelineCell(labels: TrendLabels, entry: Entry | null): Html {
  const state = timeline(entry);
  return badge(labels.timeline[state], TIMELINE_TONE[state]);
}

// A number beside its icon, with the locale's words around it for assistive technology alone.
function stat(
  locale: PageContext["locale"]["id"],
  template: string,
  icon: Html,
  count: number,
): Html {
  const [before = "", after = ""] = template.split("{count}");
  return html`<span class="stat"
    >${icon}${before === "" ? nothing : html`<span class="visually-hidden">${before}</span>`}<span
      class="stat-number"
      >${formatCount(locale, count)}</span
    >${after === "" ? nothing : html`<span class="visually-hidden">${after}</span>`}</span
  >`;
}

// Where the story can be read: its entry when the timeline lists it, the original when it links
// out, and its discussion.
function readings(
  ctx: PageContext,
  labels: TrendLabels,
  story: Story | Left,
  entry: Entry | null,
): Html[] {
  const inside =
    entry !== null && timeline(entry) === "listed" ? ctx.sitePath(entryPath(entry.id)) : null;
  return [
    readButton(inside, labels.read.inside, "inside", labels.readShort.inside),
    readButton(story.url, labels.read.original, "original", labels.readShort.original),
    readButton(
      story.discussionUrl,
      labels.read.discussion,
      "discussion",
      labels.readShort.discussion,
    ),
  ].filter((button) => button !== null);
}

// The story's title and numbers. With anywhere to read it, they open in place to show where.
function storyCell(
  ctx: PageContext,
  labels: TrendLabels,
  story: Story | Left,
  entry: Entry | null,
): Html {
  const head = html`<span class="${story.heat >= WARM ? "story-title story-warm" : "story-title"}"
      >${story.title}</span
    ><span class="story-stats"
      >${stat(ctx.locale.id, labels.points, flameIcon, story.points)}${stat(
        ctx.locale.id,
        labels.comments,
        messageSquareIcon,
        story.comments,
      )}</span
    >`;
  const buttons = readings(ctx, labels, story, entry);
  return buttons.length === 0
    ? html`<div class="story">${head}</div>`
    : html`<details class="story" name="trend-story">
        <summary>${head}</summary>
        <p class="read-actions story-actions">${buttons}</p>
      </details>`;
}

// The line of how the heat moved, on the 0 to 100 scale every row shares, against the heat that
// matters to the row, then the current heat. The line is grey below that heat, and wholly grey
// for a story that left the board.
function heatCell(
  labels: TrendLabels,
  story: Story | Left,
  quiet: boolean,
  threshold: number,
): Html {
  const line = sparkline({
    values: story.line,
    text: labels.line,
    format: (heat) => String(Math.round(heat)),
    scale: { min: 0, max: 100 },
    steadyWithin: STEADY_HEAT,
    width: 150,
    height: 40,
    tone: quiet ? "quiet" : story.heat >= HOT ? "strong" : "normal",
    fit: true,
    threshold,
  });
  return html`<span class="heat"
    >${line}<span class="heat-value">${String(Math.round(story.heat))}</span></span
  >`;
}

function qualifiedCell(labels: TrendLabels, story: Story): Html {
  if (story.published) return badge(labels.qualified.yes, "strong");
  return story.relevance === "unrelated"
    ? badge(labels.qualified.unrelated, "muted")
    : badge(labels.qualified.no, "neutral");
}

function cells(
  ctx: PageContext,
  labels: TrendLabels,
  config: HnConfig,
  row: Row,
): Record<TrendColumn, Html> {
  const { story, entry, deliveries } = row;
  return {
    rank: html`<span class="rank">${String(story.rank)}</span>`,
    story: storyCell(ctx, labels, story, entry),
    // A story on the board qualifies by heat when its samples run at this heat.
    heat: heatCell(labels, story, false, burstFloor(config)),
    qualified: qualifiedCell(labels, story),
    timeline: timelineCell(labels, entry),
    notification: notificationCell(labels, deliveries),
  };
}

async function lookUp<S extends Story | Left>(
  ctx: PageContext,
  story: S,
  published: boolean,
): Promise<Row<S>> {
  if (!published) return { story, entry: null, deliveries: [] };
  const key = String(story.id);
  const entry = await ctx.entries.get(key);
  // Deliveries are planned only for an entry whose outcome is notify.
  const deliveries = entry?.outcome === "notify" ? await ctx.entries.deliveries(key) : [];
  return { story, entry, deliveries };
}

async function inWaves<T, R>(items: readonly T[], each: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let at = 0; at < items.length; at += LOOKUPS_IN_FLIGHT) {
    results.push(...(await Promise.all(items.slice(at, at + LOOKUPS_IN_FLIGHT).map(each))));
  }
  return results;
}

const DASH = "—";

function leftAtCell(ctx: PageContext, labels: TrendLabels, story: Left): Html {
  if (story.leftAt === null) return nothing;
  const time = timeDisplay({
    iso: new Date(story.leftAt).toISOString(),
    text: formatMoment(ctx.locale.id, story.leftAt, ctx.timeZone, ctx.now()),
    title: formatDateTime(ctx.locale.id, story.leftAt, ctx.timeZone),
  });
  return html`<span class="cell-note left-at">${fill(labels.left.at, "time", time)}</span>`;
}

// The stories that left the board and are on the timeline, each with its heat line, drawn grey.
async function leftSection(
  ctx: PageContext,
  labels: TrendLabels,
  config: HnConfig,
  board: Board,
): Promise<Html> {
  const found = await inWaves(board.left, (story) => lookUp(ctx, story, true));
  const listed = found.filter(({ entry }) => timeline(entry) === "listed");
  if (listed.length === 0) return nothing;
  const table = dataTable({
    caption: labels.left.caption,
    columns: COLUMNS.map((column) => ({ ...column, label: labels.columns[column.key] })),
    rows: listed.map(({ story, entry, deliveries }) => ({
      rank: leftAtCell(ctx, labels, story),
      story: storyCell(ctx, labels, story, entry),
      // A story on the timeline can still be raised to a notification at this heat.
      heat: heatCell(
        labels,
        story,
        true,
        levelFloor(config.push.borderlineMinHeatLevel, config.heatLevels),
      ),
      qualified: badge(DASH, "muted"),
      timeline: timelineCell(labels, entry),
      notification: notificationCell(labels, deliveries),
    })),
  });
  return html`<section class="board-left" aria-labelledby="left-title">
    <h2 id="left-title">${labels.left.title}</h2>
    ${table}
  </section>`;
}

function updatedLine(ctx: PageContext, labels: TrendLabels, board: Board): Html {
  const time = timeDisplay({
    iso: new Date(board.at).toISOString(),
    text: formatRelativeTime(ctx.locale.id, board.at, ctx.now()),
    title: formatDateTime(ctx.locale.id, board.at, ctx.timeZone),
  });
  return fill(labels.updated.replace("{count}", String(board.stories.length)), "time", time);
}

async function renderTrend(ctx: PageContext, config: HnConfig, url: URL): Promise<PageBody> {
  const labels = TREND_LABELS[ctx.locale.id];
  const stored = await ctx.state.get(META, BOARD_KEY);
  if (stored === null) {
    const empty = html`${edgeTitle(labels.title, null, trendingUpIcon)}${notice(labels.empty, "empty")}`;
    return { title: labels.title, html: await toSafeHtml(empty) };
  }
  const board = parse(boardSchema, stored.value, "hn board");
  const time = timeDisplay({
    iso: new Date(board.at).toISOString(),
    text: formatDateTime(ctx.locale.id, board.at, ctx.timeZone),
  });
  const stale = ctx.now() - board.at > 2 * config.pollEveryMinutes * MINUTE;
  const all = url.searchParams.has("all");
  const shown = all ? board.stories : board.stories.slice(0, SHOWN);
  const rows = await inWaves(shown, (story) => lookUp(ctx, story, story.published));
  const table = dataTable({
    caption: labels.caption,
    columns: COLUMNS.map((column) => ({ ...column, label: labels.columns[column.key] })),
    rows: rows.map((row) => cells(ctx, labels, config, row)),
  });
  const rest = board.stories.length - shown.length;
  const more =
    rest > 0
      ? html`<p class="board-more">
          ${pillLink(
            `${url.pathname}?all=1`,
            labels.showAll.replace("{count}", String(rest)),
            "outline",
          )}
        </p>`
      : nothing;
  const markup = html`${edgeTitle(labels.title, updatedLine(ctx, labels, board), trendingUpIcon)}
  ${stale ? notice(fill(labels.stale, "time", time), "warning") : nothing}
  ${board.stories.length === 0 ? notice(labels.empty, "empty") : html`${table}${more}`}
  ${await leftSection(ctx, labels, config, board)}`;
  return { title: labels.title, html: await toSafeHtml(markup) };
}

/**
 * The trend board at `/s/hn/trend`: the latest completed poll's ranked stories, the first eight
 * unless `?all` asks for every one, how each one's heat moved, and whether it reached the bar,
 * the timeline and a notification; then the stories on the timeline that have left the board.
 */
export function trendPage(config: HnConfig): SourcePage {
  return {
    nav: {
      en: TREND_LABELS.en.nav,
      ja: TREND_LABELS.ja.nav,
      "zh-CN": TREND_LABELS["zh-CN"].nav,
    },
    render: (ctx, request) => renderTrend(ctx, config, request.url),
  };
}
