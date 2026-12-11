import { iconPathSchema } from "@tracker/engine";
import type { Origin } from "@tracker/engine";

import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

/**
 * Where an entry came from: its icon on the shared tile, then its name. The icon is drawn over
 * the generic tile and named by nothing, so a missing file leaves the generic tile rather than a
 * broken image, and an entry without an icon shows the generic tile alone.
 */
export function originMark(origin: Origin): Html {
  return html`<span class="origin"
    >${originTile(origin.icon)}<span class="origin-name">${origin.name}</span></span
  >`;
}

export function originTile(path: Origin["icon"]): Html {
  // Bump this when replacing artwork at an existing path, including icons on stored entries.
  const icon =
    path !== null && iconPathSchema.safeParse(path).success ? `${path}?v=20261211b` : null;
  return html`<span class="tile"
    >${
      icon === null
        ? nothing
        : html`<img src="${icon}" alt="" width="22" height="22" loading="lazy" decoding="async" />`
    }</span
  >`;
}
