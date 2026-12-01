import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

export interface FieldProps {
  readonly name: string;
  readonly label: string;
  readonly type?: "url" | "password" | "text";
  readonly placeholder?: string;
  readonly value?: string;
  readonly required?: boolean;
  readonly autocomplete?: string;
  readonly maxLength?: number;
  // What is wrong with the value sent last, shown under the field.
  readonly error?: string | null;
}

function errorLine(id: string, error: string | null | undefined): Html {
  return error === null || error === undefined
    ? nothing
    : html`<p class="field-error" id="${id}-error">${error}</p>`;
}

/** A labelled one-line input. */
export function textField(props: FieldProps): Html {
  const id = `field-${props.name}`;
  const invalid = props.error !== null && props.error !== undefined;
  return html`<div class="field">
    <label for="${id}">${props.label}</label>
    <input
      id="${id}"
      name="${props.name}"
      type="${props.type ?? "text"}"
      ${props.placeholder === undefined ? nothing : html`placeholder="${props.placeholder}"`}
      ${props.value === undefined || props.value === "" ? nothing : html`value="${props.value}"`}
      ${props.required === true ? html`required` : nothing}
      ${props.autocomplete === undefined ? nothing : html`autocomplete="${props.autocomplete}"`}
      ${props.maxLength === undefined ? nothing : html`maxlength="${String(props.maxLength)}"`}
      ${invalid ? html`aria-invalid="true" aria-describedby="${id}-error"` : nothing}
    />
    ${errorLine(id, props.error)}
  </div>`;
}

/** A labelled box for a few lines of text. */
export function textArea(props: Omit<FieldProps, "type" | "autocomplete">): Html {
  const id = `field-${props.name}`;
  return html`<div class="field">
    <label for="${id}">${props.label}</label>
    <textarea
      id="${id}"
      name="${props.name}"
      rows="4"
      ${props.placeholder === undefined ? nothing : html`placeholder="${props.placeholder}"`}
      ${props.maxLength === undefined ? nothing : html`maxlength="${String(props.maxLength)}"`}
    >
${props.value ?? ""}</textarea>
    ${errorLine(id, props.error)}
  </div>`;
}

/** A value the form sends without showing it. */
export function hiddenField(name: string, value: string): Html {
  return html`<input type="hidden" name="${name}" value="${value}" />`;
}

/**
 * A form that posts to a path on this site. `block` makes its button span the form. The button
 * shrinks a little while pressed.
 */
export function postForm(action: string, fields: Html, button: string, block = false): Html {
  return html`<form
    class="post-form${block ? " post-form-block" : ""}"
    method="post"
    action="${action}"
  >
    ${fields}
    <button class="pill pill-primary" type="submit">${button}</button>
  </form>`;
}

/** A plain list whose items are marked with a gold dot. */
export function dotList(items: readonly string[]): Html {
  return html`<ul class="dot-list">
    ${items.map((item) => html`<li>${item}</li>`)}
  </ul>`;
}
