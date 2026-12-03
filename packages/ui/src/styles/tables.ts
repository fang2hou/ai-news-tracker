// The story cell draws the row highlight, so the other cells stay aligned with its title as it expands.
export const tables = `.edge-title { position: relative; justify-self: start; margin-top: 1.25rem; padding: 1.25rem 4rem 1.25rem 0; border-radius: 0 999px 999px 0; background: var(--gold-4); color: var(--deep); }
.edge-title::before { content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 100vw; background: var(--gold-4); }
.edge-title h1 { display: flex; align-items: center; gap: 0.875rem; color: var(--ink); font-size: 1.875rem; font-weight: 800; line-height: 2.625rem; }
.edge-title h1 .icon { flex: none; width: 1.75rem; height: 1.75rem; color: var(--deep); }
.edge-title p { color: var(--deep); font-size: 0.875rem; line-height: 1.5rem; }
.notice { margin-top: 1.5rem; padding: 1rem 1.25rem; border-radius: 1rem; background: var(--gold-1); box-shadow: inset 0 0 0 1px var(--gold-3); }
.edge-title + .empty, .edge-title + .notice + .empty { margin-top: 2rem; }

.badge { display: inline-flex; align-items: center; justify-content: center; min-width: 4rem; min-height: 1.75rem; padding: 0 0.75rem; border-radius: 999px; background: var(--wash); color: var(--muted); font-size: 0.8125rem; font-weight: 700; line-height: 1.25rem; white-space: nowrap; }
.badge-strong { background: var(--gold-2); color: var(--deep); }
.badge-muted { min-width: 0; padding: 0; background: none; color: var(--soft); font-weight: 400; }
.badge-alert { background: #fbeee9; color: #8a2f17; }
a:has(> .badge) { text-decoration: none; }

.data-table-wrap { margin-top: 2.75rem; }
.data-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.data-table caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.data-table th { padding: 0 0 0.5rem; border-bottom: 2px solid var(--ink); color: var(--muted); font-size: 0.8125rem; font-weight: 700; line-height: 1.375rem; text-align: left; white-space: nowrap; }
.data-table tbody tr { position: relative; z-index: 0; }
.data-table td { padding: 1.25rem 0; border-bottom: 1px solid var(--wash); vertical-align: top; }
.data-table .num { width: 4.75rem; text-align: left; }
.data-table .center { width: 6.75rem; text-align: center; }
.data-table .badge { max-width: 100%; white-space: normal; }
.data-table :is(th, td):not(.num, .lead, .center) { width: 15rem; }
.data-table td.lead { padding-right: 2rem; }
.story-title { display: block; font-size: 1.0625rem; line-height: 1.75rem; }
.story-warm { font-weight: 700; }
.story > summary { display: block; list-style: none; cursor: pointer; }
.story > summary::-webkit-details-marker { display: none; }
.story > summary:focus-visible { outline: none; }
.story-stats { display: flex; flex-wrap: wrap; gap: 0 0.75rem; margin-top: 0.3125rem; color: var(--muted); font-family: var(--font-latin); font-size: 0.8125rem; font-weight: 500; line-height: 1.25rem; }
.stat { display: inline-flex; align-items: center; gap: 0.3125rem; }
.stat .icon { flex: none; width: 0.75rem; height: 0.75rem; margin-top: -0.0625rem; color: var(--muted); }
.story-actions { padding-top: 0.9375rem; gap: 0.625rem; }
.story:not([open]) .story-actions { visibility: hidden; }
.story-actions .read { min-height: 2.375rem; padding: 0 1.125rem; font-size: 0.875rem; line-height: 1.3125rem; }
.story-actions .read:focus-visible { outline-offset: -3px; }
.story-actions .read-original { background: var(--reading-gold); }
.story-actions .read-discussion { background: var(--reading-grey); }
.data-table tr:has(details.story) { cursor: pointer; }
.data-table tr:has(details.story) td.lead::before { content: ""; position: absolute; z-index: -1; inset: 0.5rem calc(-1 * var(--row-overhang)); border-radius: var(--row-radius); corner-shape: squircle; pointer-events: none; }
@media (hover: hover) {
  .data-table tr:hover:where(:has(details.story)) td.lead::before { background: var(--wash); }
  .story-actions .read-original:hover { background: var(--gold-wash); }
  .story-actions .read-discussion:hover { background: var(--wash); }
}
.data-table tr:has(.story[open]) td.lead::before { background: var(--gold-1); }
.data-table tr:has(.story > summary:focus-visible) td.lead::before { background: var(--wash); outline: 3px solid var(--gold-6); }
.data-table tr:has(.story[open] > summary:focus-visible) td.lead::before { background: var(--gold-1); }
.cell-note { display: block; margin-top: 0.25rem; color: var(--soft); font-size: 0.8125rem; line-height: 1.375rem; }
.rank { font-family: var(--font-latin); font-size: 2.25rem; font-weight: 600; line-height: 2.75rem; }
.data-table tbody tr:first-child .rank { color: var(--gold-6); }
.heat { display: inline-flex; align-items: center; gap: 1rem; }
.heat .sparkline { min-width: 0; }
.heat .sparkline > svg { width: 100%; max-width: 9.375rem; height: 2.5rem; }
.heat-value { min-width: 3rem; font-family: var(--font-latin); font-size: 1.375rem; font-weight: 600; line-height: 2rem; }
.board-left .heat-value { color: var(--muted); }
.cell-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.375rem; justify-items: center; margin: 0; padding: 0; list-style: none; }
.cell-list li { max-width: 100%; }
.board-more { margin-top: 3.25rem; }
.board-more .pill { padding: 0 2rem; }
.board-left { margin-top: 3.75rem; }
.board-left h2 { font-size: 1.375rem; font-weight: 800; line-height: 2.125rem; }
.board-left .data-table-wrap { margin-top: 1rem; }
.board-left thead th { height: 0; padding: 0; border: 0; overflow: hidden; color: transparent; font-size: 0; line-height: 0; }
.board-left tbody tr:first-child td { border-top: 2px solid var(--ink); }
.board-left tbody tr:last-child td { border-bottom: 0; }
.left-at { word-break: keep-all; }

@media (min-width: 721px) {
  .data-table .rank { display: block; margin-top: 0.25rem; }
  .data-table .heat { display: flex; margin-top: 0.375rem; }
  .data-table td.center { padding-top: 2rem; }
  .data-table td.num .left-at { display: block; margin-top: 0.5625rem; }
}

@media (721px <= width <= 980px) {
  .data-table .num { width: 3.5rem; }
  .data-table .center { width: 12%; }
  .data-table :is(th, td):not(.num, .lead, .center) { width: 24%; }
  .data-table td.lead { padding-right: 1rem; }
}

@media (max-width: 720px) {
  .edge-title { margin-top: 0; padding: 1rem 2rem 1rem 0; }
  .edge-title h1 { font-size: 1.5rem; line-height: 2.125rem; }
  .data-table-wrap { margin-top: 1.5rem; }
  .data-table, .data-table tbody, .data-table tr, .data-table td { display: block; width: auto; }
  .data-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .data-table tr { display: flex; flex-wrap: wrap; column-gap: 0.75rem; padding: 1rem 0; border-bottom: 1px solid var(--wash); }
  .data-table td, .data-table .num, .data-table .center { width: auto; padding: 0; border: 0; text-align: left; }
  .data-table td.num { flex: 0 0 2.5rem; }
  .data-table td.lead { flex: 1 1 0; min-width: 0; padding-right: 0; }
  .data-table td:not(.num, .lead, .center) { display: flex; flex: 0 0 calc(100% - 3.25rem); align-items: center; gap: 0.75rem; margin: 0.75rem 0 0 3.25rem; }
  .data-table td.center { display: flex; flex: 1 1 0; flex-direction: column; align-items: center; gap: 0.375rem; min-width: 0; margin-top: 0.875rem; text-align: center; }
  .data-table td.center::before { content: attr(data-label); color: var(--soft); font-size: 0.75rem; line-height: 1.125rem; }
  .story-actions { gap: 0.5rem; }
  .story-actions .read { flex: 1 1 auto; min-width: 0; min-height: 2.75rem; padding: 0 0.75rem; white-space: nowrap; }
  .story-actions .read-long { display: none; }
  .story-actions .read-short { display: inline; }
  .rank { font-size: 1.5rem; line-height: 1.75rem; }
  .data-table .heat { display: flex; flex: 1 1 auto; min-width: 0; gap: 0.75rem; }
  .heat .sparkline { flex: 1 1 auto; min-width: 0; }
  .heat .sparkline > svg { width: 100%; max-width: none; height: 2rem; }
  .heat .sparkline-empty { display: flex; align-items: center; min-height: 2rem; line-height: 1.25rem; }
  .heat-value { flex: none; text-align: right; }
  .cell-list { justify-items: center; }
  .board-left tbody tr:first-child td { border-top: 0; }
  .board-left tbody tr:first-child { border-top: 2px solid var(--ink); }
  .board-left td.num { flex-basis: 100%; }
  .board-left td.lead { flex: 0 0 calc(100% - 3.25rem); margin: 0.375rem 0 0 3.25rem; }
  .data-table tr:has(details.story) td.lead::before { inset: 0.25rem -0.75rem; }
}
`;
