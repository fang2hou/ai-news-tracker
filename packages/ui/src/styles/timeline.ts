// The timeline: the hero and the panel beside it, the filters, the day groups and their rows.
export const timeline = `.top { display: grid; grid-template-columns: minmax(0, 780fr) minmax(0, 372fr); gap: 3rem; margin-top: 1.25rem; }
.top-panel { grid-template-columns: minmax(0, 1fr); }
.top:not(:has(.board)) { grid-template-columns: minmax(0, 1fr); }
.hero { position: relative; min-height: 24.5rem; padding: 2.5rem 7.5rem 1.75rem 0; border-radius: 0 999px 999px 0; background: var(--gold-4); }
.hero::before { content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 100vw; background: var(--gold-4); }
.hero-date { color: var(--deep); font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; }
.hero-kicker { display: flex; align-items: center; gap: 0.75rem; margin-top: 1rem; color: var(--deep); font-size: 1rem; font-weight: 700; line-height: 1.625rem; }
.hero-title { margin-top: 0.875rem; font-size: 2.375rem; font-weight: 800; line-height: 3.375rem; }
.hero-origin { display: block; font-weight: 700; }
.hero-headline { display: block; }
.hero-summary { max-width: 37.5rem; margin-top: 1rem; font-size: 1.0625rem; line-height: 1.875rem; }
.hero-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem 1.25rem; margin-top: 2.875rem; }
.hero-original { color: var(--deep); font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; text-decoration: none; }
.hero-original:hover { color: var(--ink); text-decoration: underline; }

.board { position: relative; padding: 2.25rem 0 2.25rem 2.75rem; border-radius: 2.5rem 0 0 2.5rem; background: var(--ink); color: var(--white); }
.board::after { content: ""; position: absolute; top: 0; bottom: 0; left: 100%; width: 100vw; background: var(--ink); }
.top-panel .board { padding-right: 2.75rem; }
.board-title { color: var(--gold-3); font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; }
.board .figure-list { display: grid; margin: 1.5rem 0 0; padding: 0; list-style: none; }
.board .figure-list li { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 1rem; align-items: start; padding: 0.75rem 0; border-top: 1px solid var(--board-rule); }
.board .figure-list li:first-child { padding-top: 0; border-top: 0; }
.board .figure-list li:nth-child(n + 5) { display: none; }
.board .figure { grid-row: 1 / 3; font-family: var(--font-latin); font-size: 2.125rem; font-weight: 600; line-height: 2.75rem; color: var(--white); }
.board .figure-label { margin-top: 0.125rem; font-family: var(--font-latin); font-size: 0.9375rem; font-weight: 500; line-height: 1.375rem; text-align: right; }
.board time { color: var(--soft); font-size: 0.8125rem; line-height: 1.25rem; text-align: right; }
.board li:first-child .figure, .board li:first-child time { color: var(--gold-3); }

.stream { position: relative; margin-top: 3.5rem; }
.filters { position: absolute; top: -0.375rem; right: 0; }
.filters ul { display: flex; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
.filter { display: inline-flex; align-items: center; min-height: 2.25rem; padding: 0 1.125rem; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--line); color: var(--muted); font-size: 0.875rem; font-weight: 500; line-height: 1.3125rem; text-decoration: none; white-space: nowrap; }
.filter:hover { color: var(--ink); }
.filter[aria-current="page"] { background: var(--ink); box-shadow: none; color: var(--white); }
.day + .day { margin-top: 1.375rem; }
.day-title { font-size: 1.375rem; font-weight: 800; line-height: 2.125rem; }
.rows { margin: 0.375rem 0 0; padding: 0; list-style: none; }
.row { position: relative; isolation: isolate; display: grid; grid-template-columns: 4.75rem 6.25rem minmax(0, 1fr) 10.375rem 10.625rem; align-items: center; padding: 1.375rem 0; }
.row::after { content: ""; position: absolute; left: 11rem; right: 0; bottom: 0; height: 1px; background: var(--wash); }
.row::before { content: ""; position: absolute; z-index: -1; inset: 0 -0.75rem 0 10.25rem; border-radius: 0.875rem; background: var(--gold-1); opacity: 0; }
.row:hover::before { opacity: 1; }
.row:hover .spark-end { transform: scale(1.75); }
.row-time { color: var(--soft); font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; }
.row-text { min-width: 0; padding-right: 1.75rem; }
.row-title { font-size: 1.1875rem; font-weight: 700; line-height: 1.78125rem; }
.row-link { color: var(--ink); text-decoration: none; }
.row-link:hover { color: var(--ink); }
.row-link::after { content: ""; position: absolute; inset: 0; }
.row-link:focus-visible { outline: none; }
.row:has(.row-link:focus-visible) { outline: 3px solid var(--gold-6); outline-offset: 2px; border-radius: 0.5rem; }
.row-summary { margin-top: 0.375rem; color: var(--muted); font-size: 0.875rem; line-height: 1.5rem; }
.row-origin { min-width: 0; }
.row-metric { justify-self: end; }
.row-pulse { display: flex; align-items: center; gap: 0.625rem; }
.row-pulse svg { width: 6.5rem; height: 2rem; }
.pulse-word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.pulse-number { display: inline-block; min-width: 3.5rem; font-size: 1.375rem; font-weight: 600; line-height: 2rem; text-align: right; }
.row-figure { font-size: 1.625rem; font-weight: 600; line-height: 2.25rem; }
.pager { display: flex; justify-content: space-between; gap: 1rem; margin-top: 1.375rem; }
.pager-next { margin-left: auto; padding: 0 1.5rem; }
.empty { padding: 4rem 0; color: var(--muted); }

@media (max-width: 720px) {
  .top { display: block; margin-top: 0; }
  .hero { min-height: 0; padding: 1.75rem 1.25rem 2.25rem 0; border-radius: 0 4.5rem 4.5rem 0; }
  .hero-date { font-size: 0.8125rem; line-height: 1.375rem; }
  .hero-kicker { margin-top: 0.625rem; font-size: 0.9375rem; }
  .hero-title { margin-top: 0.75rem; font-size: 1.625rem; line-height: 2.375rem; }
  .hero-summary { margin-top: 0.75rem; font-size: 0.9375rem; line-height: 1.625rem; }
  .hero-actions { margin-top: 1.75rem; gap: 0.75rem 1rem; }
  .hero-actions .pill-primary { padding: 0 2rem; }
  .hero-original { font-size: 0.875rem; }
  .board { margin-top: 1.5rem; padding: 1.25rem 1.5rem 1.5rem; border-radius: 1.75rem; }
  .board::after { content: none; }
  .board-title { font-size: 0.8125rem; line-height: 1.375rem; }
  .board .figure-list { grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 0.5rem; margin-top: 0.625rem; }
  .board .figure-list li, .board .figure-list li:first-child { display: block; padding: 0; border-top: 0; }
  .board .figure-list li:nth-child(n + 4) { display: none; }
  .board .figure { display: block; font-size: 1.5rem; line-height: 2rem; }
  .board .figure-label { display: block; margin-top: 0.125rem; overflow: hidden; color: var(--soft); font-size: 0.75rem; font-weight: 400; line-height: 1.25rem; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
  .board time { display: none; }
  .stream { margin-top: 2.25rem; }
  .filters { position: static; margin: 0 calc(-1 * var(--gutter)) 1.25rem; padding: 0 var(--gutter); overflow-x: auto; }
  .day-title { font-size: 1.25rem; line-height: 2rem; }
  .rows { margin-top: 1.25rem; }
  .row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "tier time" "text text" "origin metric"; padding: 0 0 0.875rem; margin-bottom: 0.875rem; }
  .row::after { left: 0; }
  .row::before { content: none; }
  .row-time { grid-area: time; font-size: 0.8125rem; text-align: right; }
  .row-tier { grid-area: tier; }
  .row-text { grid-area: text; margin-top: 0.625rem; padding-right: 0; }
  .row-title { font-size: 1.0625rem; line-height: 1.59375rem; }
  .row-summary { margin-top: 0.5rem; }
  .row-origin { grid-area: origin; margin-top: 0.5rem; }
  .row-origin .origin-name { font-size: 0.8125rem; }
  .row-metric { grid-area: metric; margin-top: 0.5rem; }
  .row-pulse { flex-direction: row-reverse; gap: 0.875rem; }
  .row-pulse svg { width: 4.75rem; height: 1.5rem; }
  .pulse-word { position: static; width: auto; height: auto; overflow: visible; clip-path: none; }
  .pulse-value { color: var(--soft); font-size: 0.75rem; line-height: 1.375rem; }
  .pulse-number { min-width: 0; font-family: inherit; font-size: inherit; font-weight: 400; line-height: inherit; }
  .row-figure { display: none; }
}
`;
