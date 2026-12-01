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
  const icon =
    origin.icon !== null && iconPathSchema.safeParse(origin.icon).success ? origin.icon : null;
  return html`<span class="origin"
    ><span class="tile"
      >${
        icon === null
          ? nothing
          : html`<img
              src="${icon}"
              alt=""
              width="22"
              height="22"
              loading="lazy"
              decoding="async"
            />`
      }</span
    ><span class="origin-name">${origin.name}</span></span
  >`;
}
