import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";
import { chevronRightIcon } from "./icons.ts";
import { timeDisplay } from "./time.ts";
import type { TimeText } from "./time.ts";

export interface FigureListItem {
  // A short figure shown first, such as a version.
  readonly figure: string;
  readonly label: string;
  readonly time: TimeText | null;
  // A path on the site the whole row opens, or null when there is nothing to open.
  readonly href: string | null;
}

function row(item: FigureListItem): Html {
  const content = html`<span class="figure">${item.figure}</span>
    <span class="figure-label">${item.label}</span>
    ${item.time === null ? nothing : timeDisplay(item.time)}`;
  return item.href === null
    ? html`<li><span class="figure-row">${content}</span></li>`
    : html`<li>
        <a class="figure-row" href="${item.href}"
          >${content}<span class="figure-arrow">${chevronRightIcon}</span></a
        >
      </li>`;
}

/**
 * A list of short figures, each with what it belongs to and when it was seen, and how many
 * there are. The list scrolls inside its frame when it outgrows it, and the page's script fades
 * the edges that have more to show.
 */
export function figureList(items: readonly FigureListItem[], count: string): Html {
  return html`<p class="figure-count">${count}</p>
    <div class="figure-scroll">
      <ul class="figure-list" data-edges>
        ${items.map(row)}
      </ul>
    </div>`;
}
