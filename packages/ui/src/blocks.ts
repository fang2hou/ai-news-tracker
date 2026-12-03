import type { Block } from "@tracker/engine";

import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";
import { prose } from "./prose.ts";

/** The headings a block shows when it has no title of its own. */
export interface BlockCopy {
  readonly points: string;
  readonly discussion: string;
  // Opens a point's note, which is the model's reading of it rather than a fact from the source.
  readonly insight: string;
}

// A strong item's label is set dark, so it reads before the others.
const labelClass = (item: { readonly strong?: boolean }): string =>
  item.strong === true ? "point-label point-label-strong" : "point-label";

// Items with labels set them in a fixed-width column, so the texts line up.
function points(block: Extract<Block, { kind: "points" }>, copy: BlockCopy): Html {
  const labelled = block.items.some((item) => item.label !== undefined);
  const items = block.items.map(
    (item) =>
      html`<li>
        ${labelled ? html`<span class="${labelClass(item)}">${item.label ?? ""}</span>` : nothing}
        <div class="point-body">
          <p class="point-text">${prose(item.text)}</p>
          ${
            item.note === undefined
              ? nothing
              : html`<p class="point-note">
                  <span class="point-note-label">${copy.insight}</span>${prose(item.note)}
                </p>`
          }
        </div>
      </li>`,
  );
  return html`<section class="block block-points">
    <h2>${block.title ?? copy.points}</h2>
    <ul class="${labelled ? "points points-labelled" : "points"}">
      ${items}
    </ul>
  </section>`;
}

function discussion(block: Extract<Block, { kind: "discussion" }>, copy: BlockCopy): Html {
  const stances = block.stances.map(
    (stance) =>
      html`<li class="stance">
        <p class="stance-label">${stance.label}</p>
        <p class="stance-text">${prose(stance.text)}</p>
      </li>`,
  );
  return html`<section class="block block-discussion">
    <h2>${copy.discussion}</h2>
    <p class="discussion-summary">${prose(block.summary)}</p>
    ${
      stances.length === 0
        ? nothing
        : html`<ul class="stances">
            ${stances}
          </ul>`
    }
  </section>`;
}

/** One block. A new block kind fails to compile here until it has a renderer. */
export function renderBlock(block: Block, copy: BlockCopy): Html {
  switch (block.kind) {
    case "points":
      return points(block, copy);
    case "discussion":
      return discussion(block, copy);
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}
