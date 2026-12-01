import type { SourcePanel } from "@tracker/engine";
import { formatDateTime, formatRelativeTime } from "@tracker/locale";
import { figureList, toSafeHtml } from "@tracker/ui";
import type { FigureListItem } from "@tracker/ui";

import { watchName } from "./config.ts";
import type { ChangelogConfig } from "./config.ts";
import { PANEL_TITLES } from "./labels.ts";
import { LATEST, latestSchema } from "./latest.ts";

const SHOWN = 6;

/**
 * The timeline panel: the watched tools with the latest version seen for each, newest first.
 * Only watches still in the configuration are shown, under their current label.
 */
export function latestPanel(config: ChangelogConfig): SourcePanel {
  const watches = new Map(config.watch.map((watch) => [watchName(watch), watch]));
  return {
    async render(ctx) {
      const rows = await ctx.state.list(LATEST, { limit: 100 });
      const shown = rows
        .flatMap((row) => {
          const watch = watches.get(row.key);
          const latest = latestSchema.safeParse(row.value).data;
          if (latest === undefined) ctx.log.warn("changelog.latest_unreadable", { key: row.key });
          return watch === undefined || latest === undefined ? [] : [{ watch, latest }];
        })
        .toSorted(
          (a, b) =>
            b.latest.seenAt - a.latest.seenAt ||
            watchName(a.watch).localeCompare(watchName(b.watch)),
        )
        .slice(0, SHOWN);
      if (shown.length === 0) return null;
      const now = ctx.now();
      const items = shown.map(({ watch, latest }): FigureListItem => ({
        figure: latest.figure,
        label: watch.label,
        time: {
          iso: new Date(latest.seenAt).toISOString(),
          text: formatRelativeTime(ctx.locale.id, latest.seenAt, now),
          title: formatDateTime(ctx.locale.id, latest.seenAt, ctx.timeZone),
        },
      }));
      return { title: PANEL_TITLES[ctx.locale.id], html: await toSafeHtml(figureList(items)) };
    },
  };
}
