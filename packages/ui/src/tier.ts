import type { Tier } from "@tracker/engine";

import { html } from "./html.ts";
import type { Html } from "./html.ts";

export interface TierLabel {
  readonly tier: Tier;
  readonly label: string;
}

// The label carries the meaning; the class only changes the dot beside it.
export function tierBadge(tier: TierLabel): Html {
  return html`<span class="tier tier-${tier.tier}">${tier.label}</span>`;
}
