import { html } from "./html.ts";
import type { Html } from "./html.ts";

/**
 * Text to be read and copied as it is, such as a configuration. A line too long for its box breaks
 * after a slash, so an address wraps between its parts; the text itself is unchanged.
 */
export function codeBlock(id: string, text: string): Html {
  const parts = text.split("/").map((part, index) => (index === 0 ? part : html`/<wbr />${part}`));
  return html`<pre class="code-block" id="${id}"><code>${parts}</code></pre>`;
}

/**
 * A button that copies the text of the element `target` names. It needs the site's script, which
 * shows it; without the script it stays hidden and the text can still be selected by hand. After
 * a copy it reads `done` for a moment.
 */
export function copyButton(target: string, label: string, done: string): Html {
  return html`<button
    class="pill pill-copy"
    type="button"
    data-copy="${target}"
    data-done="${done}"
    aria-live="polite"
    hidden
  >
    ${label}
  </button>`;
}

/** Names in code type, each with what it does. */
export function nameList(items: readonly { readonly name: string; readonly text: string }[]): Html {
  return html`<dl class="name-list">
    ${items.map(
      (item) =>
        html`<div>
          <dt>${item.name}</dt>
          <dd>${item.text}</dd>
        </div>`,
    )}
  </dl>`;
}
