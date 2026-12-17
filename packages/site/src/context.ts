import type { Tier } from "@tracker/engine";
import { formatDateTime, formatRelativeTime } from "@tracker/locale";
import type { Pack } from "@tracker/locale";
import type { BlockCopy, Html, NavItem, OpenGraph, TierLabel, TimeText } from "@tracker/ui";
import { documentShell } from "@tracker/ui";

const OG_LOCALES: Readonly<Record<Pack["id"], string>> = {
  "zh-CN": "zh_CN",
  ja: "ja_JP",
  en: "en_US",
};

/** What every page needs: copy, time formatting and the shared shell. */
export interface PageContext {
  readonly pack: Pack;
  // Scheme, host and port only.
  readonly origin: string;
  // The path a browser requests for a path on the site: under the base the site is mounted at.
  // Paths stay unprefixed through routing and navigation, and go through this when written out.
  readonly sitePath: (path: string) => string;
  readonly stylesheet: string;
  readonly script: string;
  readonly now: number;
  readonly timeZone: string;
  // The digests' archives, right after the timeline in the navigation.
  readonly digestNav: readonly { readonly href: string; readonly label: string }[];
  // Source pages that asked for a place in the navigation, after the digests.
  readonly sourceNav: readonly { readonly href: string; readonly label: string }[];
}

export function absoluteTime(ctx: PageContext, at: number): TimeText {
  return { iso: new Date(at).toISOString(), text: formatDateTime(ctx.pack.id, at, ctx.timeZone) };
}

export function relativeTime(ctx: PageContext, at: number): TimeText {
  return {
    iso: new Date(at).toISOString(),
    text: formatRelativeTime(ctx.pack.id, at, ctx.now),
    title: formatDateTime(ctx.pack.id, at, ctx.timeZone),
  };
}

export function tierLabel(ctx: PageContext, tier: Tier | null): TierLabel | null {
  return tier === null ? null : { tier, label: ctx.pack.label(`site.tier.${tier}`) };
}

export function blockCopy(ctx: PageContext): BlockCopy {
  return {
    points: ctx.pack.label("site.entry.points"),
    discussion: ctx.pack.label("site.entry.discussion"),
    insight: ctx.pack.label("card.insight"),
  };
}

export function canonical(ctx: PageContext, path: string): string {
  return `${ctx.origin}${ctx.sitePath(path)}`;
}

// The navigation item the page belongs to, by its path: "/", a digest's archive, a source page's
// path, or null for none. The status page has a route but no place in the navigation.
export type Section = string | null;

export interface PageProps {
  readonly title: string;
  readonly description: string;
  // A path on this site, or null for pages that are not worth indexing.
  readonly path: string | null;
  readonly section: Section;
  readonly openGraph?: Omit<OpenGraph, "url" | "siteName" | "locale">;
  readonly main: Html;
  // See `ShellProps.renderAfter`.
  readonly renderAfter?: string;
}

export function page(ctx: PageContext, props: PageProps): Html {
  const items: NavItem[] = [
    { href: "/", label: ctx.pack.label("site.nav.timeline") },
    ...ctx.digestNav,
    ...ctx.sourceNav,
  ].map((item) => ({
    href: ctx.sitePath(item.href),
    label: item.label,
    current: props.section === item.href,
  }));
  const url = props.path === null ? null : canonical(ctx, props.path);
  return documentShell({
    lang: ctx.pack.id,
    title: props.title,
    description: props.description,
    canonical: url,
    openGraph:
      props.openGraph === undefined || url === null
        ? null
        : {
            ...props.openGraph,
            url,
            siteName: ctx.pack.label("site.name"),
            locale: OG_LOCALES[ctx.pack.id],
          },
    noindex: props.path === null,
    stylesheet: ctx.stylesheet,
    script: ctx.script,
    siteName: ctx.pack.label("site.name"),
    home: ctx.sitePath("/"),
    skipLink: ctx.pack.label("site.skipLink"),
    nav: { label: ctx.pack.label("site.nav.label"), items },
    main: props.main,
    renderAfter: props.renderAfter,
  });
}
