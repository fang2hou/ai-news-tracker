import { entryPath } from "@tracker/engine";
import type { PageContext, SourcePanel } from "@tracker/engine";
import { formatDateTime, formatRelativeTime } from "@tracker/locale";
import { figureList, toSafeHtml } from "@tracker/ui";
import type { FigureListItem } from "@tracker/ui";

import { watchName } from "./config.ts";
import type { ChangelogConfig } from "./config.ts";
import { PANEL_COUNTS, PANEL_TITLES } from "./labels.ts";
import { LATEST, latestSchema } from "./latest.ts";
import type { Latest } from "./latest.ts";

// The entry page of the release a row names, when the timeline lists it with a document: the
// site serves no page for any other entry.
async function releasePage(ctx: PageContext, latest: Latest): Promise<string | null> {
  if (latest.key === undefined) return null;
  const entry = await ctx.entries.get(latest.key);
  if (entry === null || entry.listedAt === null) return null;
  const reading = await ctx.entries.reading(latest.key);
  return reading === null || reading.document === null ? null : ctx.sitePath(entryPath(entry.id));
}

/**
 * The timeline panel: the watched tools with the latest version seen for each, newest first,
 * each opening that version's entry when the timeline lists it. Only watches still in the
 * configuration are shown, under their current label.
 */
export function latestPanel(config: ChangelogConfig): SourcePanel {
  const watches = new Map(config.watch.map((watch) => [watchName(watch), watch]));
  return {
    async render(ctx) {
      const listed = await ctx.state.list(LATEST, { limit: 100 });
      const byKey = new Map(listed.map((row) => [row.key, row]));
      if (listed.length === 100) {
        await Promise.all(
          [...watches.keys()]
            .filter((key) => !byKey.has(key))
            .map(async (key) => {
              const row = await ctx.state.get(LATEST, key);
              if (row !== null) byKey.set(key, row);
            }),
        );
      }
      const rows = [...watches].map(([key, watch]) => ({ key, watch, row: byKey.get(key) }));
      const shown = rows
        .flatMap(({ key, watch, row }) => {
          if (row === undefined) return [];
          const latest = latestSchema.safeParse(row.value).data;
          if (latest === undefined) ctx.log.warn("changelog.latest_unreadable", { key });
          return latest === undefined ? [] : [{ watch, latest }];
        })
        .toSorted(
          (a, b) =>
            b.latest.seenAt - a.latest.seenAt ||
            watchName(a.watch).localeCompare(watchName(b.watch)),
        );
      if (shown.length === 0) return null;
      const now = ctx.now();
      const items = await Promise.all(
        shown.map(async ({ watch, latest }): Promise<FigureListItem> => ({
          figure: latest.figure,
          label: watch.label,
          icon: watch.icon,
          time: {
            iso: new Date(latest.seenAt).toISOString(),
            text: formatRelativeTime(ctx.locale.id, latest.seenAt, now),
            title: formatDateTime(ctx.locale.id, latest.seenAt, ctx.timeZone),
          },
          href: await releasePage(ctx, latest),
        })),
      );
      const count = PANEL_COUNTS[ctx.locale.id].replace("{count}", String(items.length));
      return {
        title: PANEL_TITLES[ctx.locale.id],
        html: await toSafeHtml(figureList(items, count)),
      };
    },
  };
}
