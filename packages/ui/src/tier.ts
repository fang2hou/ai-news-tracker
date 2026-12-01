import type { Tier } from "@tracker/engine";

import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

export interface TierLabel {
  readonly tier: Tier;
  readonly label: string;
}

/**
 * The importance signal: three bars of rising height, as many lit as the tier. An entry without
 * a tier shows the three bars unlit. The bars are decoration; the label beside them says it.
 */
export function signal(tier: Tier | null): Html {
  return html`<span class="signal signal-${String(tier ?? 0)}" aria-hidden="true"
    ><i></i><i></i><i></i
  ></span>`;
}

/** The signal with the tier's word, or the unlit signal alone when there is no tier. */
export function tierMark(tier: TierLabel | null): Html {
  return html`<span class="tier tier-${String(tier?.tier ?? 0)}"
    >${signal(tier?.tier ?? null)}${
      tier === null ? nothing : html`<span class="tier-label">${tier.label}</span>`
    }</span
  >`;
}
