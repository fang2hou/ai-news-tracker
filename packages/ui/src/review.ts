import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";
import { prose } from "./prose.ts";

export type StatusTone = "pending" | "published" | "declined";

/**
 * A status word that opens a card, with no script: the card shows while the pointer is over the
 * word or the card, while either holds keyboard focus, and stays open once the word is tapped or
 * clicked, until it is tapped again. `open` starts it open. The word is the summary of an empty
 * disclosure, because a browser keeps a closed disclosure's own content hidden whatever the
 * page's styles say, and hover could not show it.
 */
export function statusCard(props: {
  readonly id: string;
  readonly label: string;
  readonly tone: StatusTone;
  readonly card: Html;
  readonly open?: boolean;
}): Html {
  return html`<div class="status status-${props.tone}">
    <details class="status-toggle" ${props.open === true ? html`open` : nothing}>
      <summary aria-controls="${props.id}">${props.label}</summary>
    </details>
    <div class="status-card" id="${props.id}">${props.card}</div>
  </div>`;
}

/** A score drawn as filled segments out of `max`, with the number beside it. */
export function scoreBar(score: number, max = 3): Html {
  const segments = Array.from({ length: max }, (_, index) => index < score);
  return html`<span class="score-bar" aria-hidden="true"
    >${segments.map((on) => (on ? html`<i class="on"></i>` : html`<i></i>`))}</span
  >`;
}

/** One line of a breakdown: what is scored, its bar and number, and why. */
export function scoreRow(label: string, score: number, why: string | null, max = 3): Html {
  return html`<div class="score-row">
    <dt>${label}</dt>
    <dd>
      ${scoreBar(score, max)}<span class="score-value latin">${String(score)}</span>
      ${why === null ? nothing : html`<span class="score-why">${prose(why)}</span>`}
    </dd>
  </div>`;
}

/** The total a breakdown adds up to, set apart in its own band, with the bar it is held to. */
export function scoreBand(label: string, value: string, bar: string): Html {
  return html`<p class="score-band">
    <span class="score-band-label">${label}</span
    ><span class="score-band-value latin">${value}</span><span class="score-band-bar">${bar}</span>
  </p>`;
}
