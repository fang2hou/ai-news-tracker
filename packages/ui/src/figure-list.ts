import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";
import { timeDisplay } from "./time.ts";
import type { TimeText } from "./time.ts";

export interface FigureListItem {
  // A short figure shown first, such as a version.
  readonly figure: string;
  readonly label: string;
  readonly time: TimeText | null;
}

/** A list of short figures, each with what it belongs to and when it was seen. */
export function figureList(items: readonly FigureListItem[]): Html {
  return html`<ul class="figure-list">
    ${items.map(
      (item) =>
        html`<li>
          <span class="figure">${item.figure}</span>
          <span class="figure-label">${item.label}</span>
          ${item.time === null ? nothing : timeDisplay(item.time)}
        </li>`,
    )}
  </ul>`;
}
