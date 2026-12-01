import { html } from "./html.ts";
import type { Html } from "./html.ts";

/** A point in time already formatted for the reader. */
export interface TimeText {
  readonly iso: string;
  readonly text: string;
  // The full date and time, shown on hover when `text` is relative.
  readonly title?: string;
}

export function timeDisplay(time: TimeText): Html {
  return time.title === undefined
    ? html`<time datetime="${time.iso}">${time.text}</time>`
    : html`<time datetime="${time.iso}" title="${time.title}">${time.text}</time>`;
}
