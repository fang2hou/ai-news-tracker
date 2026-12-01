// What source pages build from: the edge title, notices, state pills and the data table.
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
.data-table td { padding: 1.25rem 0; border-bottom: 1px solid var(--wash); vertical-align: middle; }
.data-table .num { width: 4.75rem; text-align: left; }
.data-table .center { width: 6.75rem; text-align: center; }
.data-table :is(th, td):not(.num, .lead, .center) { width: 15rem; }
.data-table td.lead { padding-right: 2rem; }
.data-table td.lead a { color: var(--ink); text-decoration: none; }
.data-table td.lead a:hover { text-decoration: underline; }
.story-title { display: block; font-size: 1.0625rem; line-height: 1.75rem; }
.story-warm { font-weight: 700; }
.cell-note { display: block; margin-top: 0.25rem; color: var(--soft); font-size: 0.8125rem; line-height: 1.375rem; }
.data-table td.lead .cell-note a { color: inherit; }
.rank { font-family: var(--font-latin); font-size: 2.25rem; font-weight: 600; line-height: 2.75rem; }
.data-table tbody tr:first-child .rank { color: var(--gold-6); }
.heat { display: inline-flex; align-items: center; gap: 1rem; }
.heat svg { width: 9.375rem; height: 2.5rem; }
.heat-value { min-width: 3rem; font-family: var(--font-latin); font-size: 1.375rem; font-weight: 600; line-height: 2rem; }
.board-left .heat-value { color: var(--muted); }
.cell-list { display: grid; gap: 0.375rem; justify-items: center; margin: 0; padding: 0; list-style: none; }
.board-more { margin-top: 3.25rem; }
.board-more .pill { padding: 0 2rem; }
.board-left { margin-top: 3.75rem; }
.board-left h2 { font-size: 1.375rem; font-weight: 800; line-height: 2.125rem; }
.board-left .data-table-wrap { margin-top: 1rem; }
.board-left thead th { height: 0; padding: 0; border: 0; overflow: hidden; color: transparent; font-size: 0; line-height: 0; }
.board-left tbody tr:first-child td { border-top: 2px solid var(--ink); }
.board-left tbody tr:last-child td { border-bottom: 0; }
.left-at { word-break: keep-all; }

@media (max-width: 720px) {
  .edge-title { margin-top: 0; padding: 1rem 2rem 1rem 0; }
  .edge-title h1 { font-size: 1.5rem; line-height: 2.125rem; }
  .data-table-wrap { margin-top: 1.5rem; }
  .data-table, .data-table tbody, .data-table tr, .data-table td { display: block; width: auto; }
  .data-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .data-table tr { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr); column-gap: 0.75rem; padding: 1rem 0; border-bottom: 1px solid var(--wash); }
  .data-table td, .data-table .num, .data-table .center { width: auto; padding: 0; border: 0; text-align: left; }
  .data-table td:not(.num):not(.lead) { grid-column: 2; display: flex; align-items: center; gap: 0.75rem; margin-top: 0.5rem; }
  .data-table td.center::before { content: attr(data-label); min-width: 5.5rem; color: var(--soft); font-size: 0.75rem; }
  .data-table td.lead { padding-right: 0; }
  .rank { font-size: 1.5rem; line-height: 1.75rem; }
  .heat svg { width: 7.5rem; height: 2rem; }
  .cell-list { justify-items: start; }
  .board-left tbody tr:first-child td { border-top: 0; }
  .board-left tbody tr:first-child { border-top: 2px solid var(--ink); }
  .board-left td.num { grid-column: 1 / -1; }
  .board-left td.lead { grid-column: 2; }
}
`;
