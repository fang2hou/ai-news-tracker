import { html } from "./html.ts";
import type { Html } from "./html.ts";

// The three Lucide icons the design uses (ISC license), drawn inline in the text colour.
function lucide(name: string, paths: Html): Html {
  return html`<svg
    class="icon icon-${name}"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    ${paths}
  </svg>`;
}

export const externalLinkIcon = lucide(
  "external-link",
  html`<path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />`,
);

export const bellIcon = lucide(
  "bell",
  html`<path d="M10.268 21a2 2 0 0 0 3.464 0" />
    <path
      d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"
    />`,
);

export const trendingUpIcon = lucide(
  "trending-up",
  html`<path d="M16 7h6v6" /> <path d="m22 7-8.5 8.5-5-5L2 17" />`,
);
