import { ASSETS } from "./assets.ts";
import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

export interface OpenGraph {
  readonly type: "website" | "article";
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly siteName: string;
  // `zh_CN`, `ja_JP`, `en_US`.
  readonly locale: string;
  readonly publishedTime?: string;
  readonly modifiedTime?: string;
}

export interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly current: boolean;
}

export interface ShellProps {
  readonly lang: string;
  readonly title: string;
  readonly description: string;
  readonly canonical: string | null;
  readonly openGraph: OpenGraph | null;
  // Error pages are not worth indexing.
  readonly noindex: boolean;
  readonly stylesheet: string;
  // The script's path, or null for a page without it. It loads in the head, before the first
  // paint, so a page reached through a view transition can tell how it was reached.
  readonly script: string | null;
  readonly siteName: string;
  // Where the brand links: the site's home page, under the base the site is mounted at.
  readonly home: string;
  readonly skipLink: string;
  readonly nav: { readonly label: string; readonly items: readonly NavItem[] };
  readonly main: Html;
  // The id of an empty element at the end of the main, for a page whose first paint must wait
  // until all of it is parsed; otherwise the first paint waits only for the main to start.
  readonly renderAfter?: string | undefined;
}

function openGraphTags(og: OpenGraph): Html {
  return html`<meta property="og:type" content="${og.type}" />
    <meta property="og:title" content="${og.title}" />
    <meta property="og:description" content="${og.description}" />
    <meta property="og:url" content="${og.url}" />
    <meta property="og:site_name" content="${og.siteName}" />
    <meta property="og:locale" content="${og.locale}" />
    ${
      og.publishedTime === undefined
        ? nothing
        : html`<meta property="article:published_time" content="${og.publishedTime}" />`
    }
    ${
      og.modifiedTime === undefined
        ? nothing
        : html`<meta property="article:modified_time" content="${og.modifiedTime}" />`
    }
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${og.title}" />
    <meta name="twitter:description" content="${og.description}" />`;
}

/**
 * The whole document: head, skip link, header with navigation, and the page's main. The first
 * paint waits until the main has started, or until `renderAfter` when the page names it, so a
 * page reached through a view transition is captured, and its script names the title it shares,
 * only once that part has been parsed.
 */
export function documentShell(props: ShellProps): Html {
  const items = props.nav.items.map(
    (item) =>
      html`<li>
        <a href="${item.href}" ${item.current ? html`aria-current="page"` : nothing}
          >${item.label}</a
        >
      </li>`,
  );
  return html`<!doctype html>
    <html lang="${props.lang}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${props.title}</title>
        <meta name="description" content="${props.description}" />
        ${props.noindex ? html`<meta name="robots" content="noindex" />` : nothing}
        ${props.canonical === null ? nothing : html`<link rel="canonical" href="${props.canonical}" />`}
        ${props.openGraph === null ? nothing : openGraphTags(props.openGraph)}
        <meta name="theme-color" content="#F7F5F0" />
        <link rel="icon" type="image/png" sizes="64x64" href="${ASSETS.favicon}" />
        <link rel="apple-touch-icon" href="${ASSETS.touchIcon}" />
        <link rel="stylesheet" href="${props.stylesheet}" />
        <link rel="expect" href="#${props.renderAfter ?? "main"}" blocking="render" />
        ${props.script === null ? nothing : html`<script src="${props.script}"></script>`}
      </head>
      <body>
        <a class="skip-link" href="#main">${props.skipLink}</a>
        <header class="site-header">
          <div class="wrap">
            <a class="brand" href="${props.home}"
              ><img
                class="brand-mark"
                src="${ASSETS.touchIcon}"
                alt=""
                width="36"
                height="36"
              /><span>${props.siteName}</span></a
            >
            <nav class="site-nav" aria-label="${props.nav.label}">
              <ul>
                ${items}
              </ul>
            </nav>
          </div>
        </header>
        <main id="main" tabindex="-1">${props.main}</main>
      </body>
    </html>`;
}
