import { entryPath } from "@tracker/engine";
import type { Delivery, Entry, PageBody, PageContext, SourcePage } from "@tracker/engine";
import { parse } from "@tracker/kernel";
import { formatCount, formatDateTime } from "@tracker/locale";
import {
  badge,
  dataTable,
  html,
  link,
  nothing,
  notice,
  pageHead,
  sparkline,
  timeDisplay,
  toSafeHtml,
} from "@tracker/ui";
import type { BadgeTone, Html } from "@tracker/ui";

import type { HnConfig, Relevance } from "../config.ts";
import { SKIP_REASONS, TREND_LABELS } from "../labels.ts";
import type { NotificationState, TimelineState, TrendColumn, TrendLabels } from "../labels.ts";
import { BOARD_KEY, META, boardSchema } from "../state.ts";
import type { Board } from "../state.ts";

const MINUTE = 60_000;

// Entry lookups in flight at once. A render reads the board once, then at most one entry and
// one delivery list per qualified story on it, and one entry per story that left it: at most
// 1 + 3 × `top` store reads.
const LOOKUPS_IN_FLIGHT = 10;
// A change of heat this small, from the first point of the line to the latest, reads as steady.
const STEADY_HEAT = 5;

type Story = Board["stories"][number];
type Left = Board["left"][number];

interface Row {
  readonly story: Story;
  readonly entry: Entry | null;
  readonly deliveries: readonly Delivery[];
}

const COLUMNS: readonly {
  readonly key: TrendColumn;
  readonly numeric?: boolean;
  readonly lead?: boolean;
}[] = [
  { key: "rank", numeric: true },
  { key: "story", lead: true },
  { key: "points", numeric: true },
  { key: "comments", numeric: true },
  { key: "heat" },
  { key: "relevance" },
  { key: "qualified" },
  { key: "timeline" },
  { key: "notification" },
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

const NOTIFICATION_TONE: Readonly<Record<NotificationState, BadgeTone>> = {
  none: "muted",
  pending: "neutral",
  sending: "neutral",
  dryRun: "muted",
  posted: "strong",
  accepted: "neutral",
  unknown: "alert",
  failed: "alert",
  expired: "muted",
  skipped: "muted",
};

const TIMELINE_TONE: Readonly<Record<TimelineState, BadgeTone>> = {
  listed: "strong",
  reading: "neutral",
  discarded: "muted",
  failed: "alert",
  none: "muted",
};

const RELEVANCE_TONE: Readonly<Record<Relevance | "unjudged", BadgeTone>> = {
  core: "strong",
  adjacent: "neutral",
  unrelated: "muted",
  unjudged: "muted",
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

function timelineCell(labels: TrendLabels, entry: Entry | null): Html {
  const state = timeline(entry);
  const shown = badge(labels.timeline[state], TIMELINE_TONE[state]);
  return state === "listed" && entry !== null
    ? html`<a href="${entryPath(entry.id)}">${shown}</a>`
    : shown;
}

function storyCell(labels: TrendLabels, story: Story | Left): Html {
  const title = link(story.url ?? story.discussionUrl, story.title);
  return story.url === null
    ? title
    : html`${title}<span class="cell-note">${link(story.discussionUrl, labels.discussion)}</span>`;
}

// The current heat with its level, and the line of how it moved, on the 0 to 100 scale every
// row shares.
function heatCell(labels: TrendLabels, story: Story | Left): Html {
  const score = String(Math.round(story.heat));
  const level =
    story.level === null
      ? nothing
      : html` ${badge(story.level, story.level === "H1" ? "neutral" : "strong")}`;
  const line = sparkline({
    values: story.line,
    text: labels.line,
    format: (heat) => String(Math.round(heat)),
    scale: { min: 0, max: 100 },
    steadyWithin: STEADY_HEAT,
  });
  return html`${score}${level} ${line}`;
}

function cells(ctx: PageContext, labels: TrendLabels, row: Row): Record<TrendColumn, Html> {
  const { story, entry, deliveries } = row;
  const relevance = story.relevance ?? "unjudged";
  return {
    rank: html`${String(story.rank)}`,
    story: storyCell(labels, story),
    points: html`${formatCount(ctx.locale.id, story.points)}`,
    comments: html`${formatCount(ctx.locale.id, story.comments)}`,
    heat: heatCell(labels, story),
    relevance: badge(labels.relevance[relevance], RELEVANCE_TONE[relevance]),
    qualified: story.published
      ? badge(labels.qualified.yes, "strong")
      : badge(labels.qualified.no, "muted"),
    timeline: timelineCell(labels, entry),
    notification: notificationCell(labels, deliveries),
  };
}

async function lookUp(ctx: PageContext, story: Story): Promise<Row> {
  if (!story.published) return { story, entry: null, deliveries: [] };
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

const LEFT_COLUMNS: readonly {
  readonly key: "story" | "points" | "comments" | "heat" | "timeline";
  readonly numeric?: boolean;
  readonly lead?: boolean;
}[] = [
  { key: "story", lead: true },
  { key: "points", numeric: true },
  { key: "comments", numeric: true },
  { key: "heat" },
  { key: "timeline" },
];

// The stories that left the board and are on the timeline, each with its heat line.
async function leftSection(ctx: PageContext, labels: TrendLabels, board: Board): Promise<Html> {
  const found = await inWaves(board.left, async (story) => ({
    story,
    entry: await ctx.entries.get(String(story.id)),
  }));
  const listed = found.filter(({ entry }) => timeline(entry) === "listed");
  if (listed.length === 0) return nothing;
  const table = dataTable({
    caption: labels.left.caption,
    columns: LEFT_COLUMNS.map((column) => ({ ...column, label: labels.columns[column.key] })),
    rows: listed.map(({ story, entry }) => ({
      story: storyCell(labels, story),
      points: html`${formatCount(ctx.locale.id, story.points)}`,
      comments: html`${formatCount(ctx.locale.id, story.comments)}`,
      heat: heatCell(labels, story),
      timeline: timelineCell(labels, entry),
    })),
  });
  return html`<div class="section-head">
      <h2>${labels.left.title}</h2>
      <p>${labels.left.lede}</p>
    </div>
    ${table}`;
}

async function renderTrend(ctx: PageContext, config: HnConfig): Promise<PageBody> {
  const labels = TREND_LABELS[ctx.locale.id];
  const stored = await ctx.state.get(META, BOARD_KEY);
  if (stored === null) {
    const empty = html`${pageHead(labels.title, labels.lede)}${notice(labels.empty, "empty")}`;
    return { title: labels.title, html: await toSafeHtml(empty) };
  }
  const board = parse(boardSchema, stored.value, "hn board");
  const time = timeDisplay({
    iso: new Date(board.at).toISOString(),
    text: formatDateTime(ctx.locale.id, board.at, ctx.timeZone),
  });
  const stale = ctx.now() - board.at > 2 * config.pollEveryMinutes * MINUTE;
  const rows = await inWaves(board.stories, (story) => lookUp(ctx, story));
  const table = dataTable({
    caption: labels.caption,
    columns: COLUMNS.map((column) => ({ ...column, label: labels.columns[column.key] })),
    rows: rows.map((row) => cells(ctx, labels, row)),
  });
  const head = pageHead(labels.title, labels.lede, fill(labels.updated, "time", time));
  const markup = html`${head}
  ${stale ? notice(fill(labels.stale, "time", time), "warning") : nothing}
  ${board.stories.length === 0 ? notice(labels.empty, "empty") : table}
  ${await leftSection(ctx, labels, board)}`;
  return { title: labels.title, html: await toSafeHtml(markup) };
}

/**
 * The trend board at `/s/hn/trend`: the latest completed poll's ranked stories, how hot each
 * is and how its heat moved, and whether it qualified, reached the timeline and was planned for
 * a notification; then the stories on the timeline that have left the board, with their lines.
 */
export function trendPage(config: HnConfig): SourcePage {
  return {
    nav: {
      en: TREND_LABELS.en.nav,
      ja: TREND_LABELS.ja.nav,
      "zh-CN": TREND_LABELS["zh-CN"].nav,
    },
    render: (ctx) => renderTrend(ctx, config),
  };
}
