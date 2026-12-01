import { html } from "./html.ts";
import type { Html } from "./html.ts";

export interface TableColumn<Key extends string> {
  readonly key: Key;
  readonly label: string;
  // Right-aligned figures on wide screens.
  readonly numeric?: boolean;
  // The column that heads each card on narrow screens.
  readonly lead?: boolean;
  // Centred on wide screens, for short states.
  readonly center?: boolean;
}

export interface TableProps<Key extends string> {
  // Names the table for assistive technology; it is not shown.
  readonly caption: string;
  readonly columns: readonly TableColumn<Key>[];
  readonly rows: readonly Readonly<Record<Key, Html | string>>[];
}

function classes(column: TableColumn<string>): string {
  return [
    column.numeric === true ? "num" : "",
    column.lead === true ? "lead" : "",
    column.center === true ? "center" : "",
  ]
    .filter((name) => name !== "")
    .join(" ");
}

function headCell(column: TableColumn<string>): Html {
  const names = classes(column);
  return names === ""
    ? html`<th scope="col">${column.label}</th>`
    : html`<th scope="col" class="${names}">${column.label}</th>`;
}

function bodyCell(column: TableColumn<string>, content: Html | string): Html {
  const names = classes(column);
  return names === ""
    ? html`<td data-label="${column.label}">${content}</td>`
    : html`<td data-label="${column.label}" class="${names}">${content}</td>`;
}

/**
 * A table that turns into one card per row on narrow screens, where each cell shows its column's
 * label beside it.
 */
export function dataTable<Key extends string>(props: TableProps<Key>): Html {
  const head = props.columns.map(headCell);
  const rows = props.rows.map(
    (row) =>
      html`<tr>
        ${props.columns.map((column) => bodyCell(column, row[column.key]))}
      </tr>`,
  );
  return html`<div class="data-table-wrap">
    <table class="data-table">
      <caption>
        ${props.caption}
      </caption>
      <thead>
        <tr>
          ${head}
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </div>`;
}
