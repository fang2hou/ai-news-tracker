import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";
import { originTile } from "./origin.ts";
import { timeDisplay } from "./time.ts";
import type { TimeText } from "./time.ts";

export interface FigureListItem {
  // A short figure, such as a version.
  readonly figure: string;
  readonly label: string;
  readonly icon: string | null;
  readonly time: TimeText | null;
  // A path on the site the whole row opens, or null when there is nothing to open.
  readonly href: string | null;
  // A short line under the row, such as what the link opens when it is not the figure's own page.
  readonly note?: string;
}

function noteLine(note: string | undefined): Html {
  return note === undefined || note === ""
    ? nothing
    : html`<span class="figure-note">${note}</span>`;
}

function row(item: FigureListItem): Html {
  const content = html`${originTile(item.icon)}
    <span class="figure-label">${item.label}</span>
    <span class="figure">${item.figure}</span>
    ${item.time === null ? nothing : timeDisplay(item.time)}${noteLine(item.note)}`;
  return item.href === null
    ? html`<li><span class="figure-row">${content}</span></li>`
    : html`<li>
        <a class="figure-row" href="${item.href}">${content}</a>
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
