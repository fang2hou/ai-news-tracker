import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";
import { tierBadge } from "./tier.ts";
import type { TierLabel } from "./tier.ts";
import { timeDisplay } from "./time.ts";
import type { TimeText } from "./time.ts";

export interface EntryCardProps {
  // A path on this site; cards never link off-site.
  readonly href: string;
  readonly headline: string;
  readonly summary: string | null;
  readonly tier: TierLabel | null;
  readonly time: TimeText | null;
  // The lead card on the first page is set larger.
  readonly featured?: boolean;
}

export function entryCard(props: EntryCardProps): Html {
  const meta =
    props.tier === null && props.time === null
      ? nothing
      : html`<p class="card-meta">
          ${props.tier === null ? nothing : tierBadge(props.tier)}
          ${props.time === null ? nothing : timeDisplay(props.time)}
        </p>`;
  return html`<article class="${props.featured === true ? "card card-featured" : "card"}">
    <h2 class="card-title"><a href="${props.href}">${props.headline}</a></h2>
    ${props.summary === null ? nothing : html`<p class="card-summary">${props.summary}</p>`} ${meta}
  </article>`;
}
