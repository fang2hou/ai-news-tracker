import type { Block } from "@tracker/engine";

import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

/** The headings a block shows when it has no title of its own. */
export interface BlockCopy {
  readonly points: string;
  readonly discussion: string;
  readonly quote: string;
}

function points(block: Extract<Block, { kind: "points" }>, copy: BlockCopy): Html {
  const items = block.items.map(
    (item) =>
      html`<li>
        ${item.label === undefined ? nothing : html`<span class="point-label">${item.label}</span>`}
        <span class="point-text">${item.text}</span>
        ${item.note === undefined ? nothing : html`<span class="point-note">${item.note}</span>`}
      </li>`,
  );
  return html`<section class="block block-points">
    <h2>${block.title ?? copy.points}</h2>
    <ul class="points">
      ${items}
    </ul>
  </section>`;
}

function discussion(block: Extract<Block, { kind: "discussion" }>, copy: BlockCopy): Html {
  const stances = block.stances.map(
    (stance) =>
      html`<li class="stance">
        <span class="stance-label">${stance.label}</span>
        <p>${stance.text}</p>
        ${
          stance.quote === undefined
            ? nothing
            : html`<blockquote class="stance-quote"><p>${stance.quote}</p></blockquote>`
        }
      </li>`,
  );
  return html`<section class="block block-discussion">
    <h2>${copy.discussion}</h2>
    <p>${block.summary}</p>
    ${
      stances.length === 0
        ? nothing
        : html`<ul class="stances">
            ${stances}
          </ul>`
    }
  </section>`;
}

function quote(block: Extract<Block, { kind: "quote" }>, copy: BlockCopy): Html {
  return html`<section class="block block-quote">
    <h2>${copy.quote}</h2>
    <figure>
      <blockquote><p>${block.text}</p></blockquote>
      ${block.source === undefined ? nothing : html`<figcaption>${block.source}</figcaption>`}
    </figure>
  </section>`;
}

/** One block. A new block kind fails to compile here until it has a renderer. */
export function renderBlock(block: Block, copy: BlockCopy): Html {
  switch (block.kind) {
    case "points":
      return points(block, copy);
    case "discussion":
      return discussion(block, copy);
    case "quote":
      return quote(block, copy);
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}
