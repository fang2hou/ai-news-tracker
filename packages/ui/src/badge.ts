import { html } from "./html.ts";
import type { Html } from "./html.ts";

// `strong` draws the eye, `muted` steps back, `alert` marks something that went wrong.
export type BadgeTone = "neutral" | "strong" | "muted" | "alert";

/** A short status word in a pill. The text carries the meaning; the tone only sets its weight. */
export function badge(text: string, tone: BadgeTone = "neutral"): Html {
  return html`<span class="badge badge-${tone}">${text}</span>`;
}
