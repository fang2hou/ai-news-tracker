import { html } from "./html.ts";
import type { Html } from "./html.ts";

// The Lucide icons the design uses (ISC license), drawn inline in the text colour.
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

export const newspaperIcon = lucide(
  "newspaper",
  html`<path d="M15 18h-5" />
    <path d="M18 14h-8" />
    <path
      d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2"
    />
    <rect width="8" height="4" x="10" y="6" rx="1" />`,
);

export const flameIcon = lucide(
  "flame",
  html`<path
    d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"
  />`,
);

export const messageSquareIcon = lucide(
  "message-square",
  html`<path
    d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"
  />`,
);
