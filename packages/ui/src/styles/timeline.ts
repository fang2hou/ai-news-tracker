// The timeline: the hero and the panel beside it, the filters, the day groups and their rows.
// The panel's list scrolls inside a frame the board's height sets, down on wide screens and
// across on narrow ones, and fades each edge that has more to show while the script runs. A row
// lights up as one rounded block, a little wider than its content, and its link covers it. The
// panel's names, times, count and rules end on the content's right edge, like the rows below;
// a row's hover arrow sits just outside that edge, in the panel's margin. The filters stick under
// the header while the list scrolls; at rest on a wide screen they sit beside the first day's
// title, and only once stuck do they draw a backdrop across the page and take the pointer.
export const timeline = `.top { display: grid; grid-template-columns: minmax(0, 780fr) minmax(0, 372fr); gap: 3rem; margin-top: 1.25rem; }
.top-panel { grid-template-columns: minmax(0, 1fr); }
.top:not(:has(.board)) { grid-template-columns: minmax(0, 1fr); }
.hero { position: relative; min-height: 24.5rem; padding: 2.5625rem 7.5rem 3.875rem 0; border-radius: 0 999px 999px 0; background: var(--gold-4); }
.hero::before { content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 100vw; background: var(--gold-4); }
.hero-kicker { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75rem; color: var(--deep); font-size: 1rem; font-weight: 700; line-height: 1.625rem; }
.hero-date { margin-left: 0.375rem; font-size: 0.8125rem; font-weight: 400; line-height: 1.3125rem; }
.hero-source { display: flex; margin-top: 2.3125rem; }
.hero-source .origin { min-height: 1.8125rem; padding: 0 0.9375rem; gap: 0.4375rem; border-radius: 999px; background: var(--ink); }
.hero-source .tile { width: 1.125rem; height: 1.125rem; border-radius: 0.28125rem; box-shadow: none; }
.hero-source .origin-name { color: var(--white); font-size: 0.875rem; font-weight: 600; line-height: 1.25rem; }
.hero-title { margin-top: 0.375rem; font-size: 2.375rem; font-weight: 800; line-height: 3.375rem; }
.hero-summary { max-width: 37.5rem; margin-top: 0.9375rem; font-size: 1.0625rem; line-height: 1.875rem; }
.hero-actions { margin-top: 3rem; }
.hero-actions .read { min-width: 9.25rem; }

.board { position: relative; display: flex; flex-direction: column; padding: 2.25rem 0 0.875rem 2.75rem; border-radius: 2.5rem 0 0 2.5rem; background: var(--ink); color: var(--white); }
.board::after { content: ""; position: absolute; top: 0; bottom: 0; left: 100%; width: 100vw; background: var(--ink); }
.top-panel .board { padding-right: 2.75rem; padding-bottom: 2.25rem; }
.board-title { padding-right: 4rem; color: var(--gold-3); font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; }
.board .figure-count { position: absolute; top: 2.25rem; right: 0; color: var(--line); font-size: 0.9375rem; line-height: 1.5rem; }
.top-panel .board .figure-count { right: 2.75rem; }
.figure-scroll { position: relative; z-index: 1; flex: 1 1 0; min-height: 0; margin: 0.75rem -1rem 0 -0.5rem; contain: size; }
.top-panel .figure-scroll { flex: none; contain: none; }
.figure-scroll::before, .figure-scroll::after { content: ""; position: absolute; z-index: 1; left: 0; right: 0; opacity: 0; pointer-events: none; }
.figure-scroll::before { top: 0; height: 1.625rem; background: linear-gradient(var(--ink), rgb(68 65 57 / 0)); }
.figure-scroll::after { bottom: 0; height: 2.375rem; background: linear-gradient(rgb(68 65 57 / 0), var(--ink)); }
.figure-scroll.more-before::before, .figure-scroll.more-after::after { opacity: 1; }
.board .figure-list { height: 100%; margin: 0; padding: 0.25rem 1rem 0.5rem 0.5rem; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; list-style: none; }
.top-panel .board .figure-list { height: auto; max-height: 24rem; }
.board .figure-list::-webkit-scrollbar { display: none; }
.board .figure-list li { border-bottom: 1px solid var(--muted); }
.figure-row { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 0.5rem; align-items: start; margin: 0 -0.5rem; padding: 0.5rem 0.5rem 0.9375rem; border-radius: 0.875rem; color: var(--white); text-decoration: none; }
a.figure-row:hover { color: var(--white); }
.figure-row:focus-visible { outline-offset: -3px; border-radius: 0.875rem; }
.board .figure { grid-row: 1 / 3; padding-right: 0.5rem; color: var(--white); font-family: var(--font-latin); font-size: 2.125rem; font-weight: 600; line-height: 2.75rem; }
.board .figure-label { grid-column: 2; margin-top: 0.125rem; font-family: var(--font-latin); font-size: 0.9375rem; font-weight: 500; line-height: 1.375rem; text-align: right; }
.board time { grid-column: 2; color: var(--soft); font-size: 0.8125rem; line-height: 1.25rem; text-align: right; }
.figure-arrow { position: absolute; top: calc(50% - 0.5rem); right: -0.375rem; display: flex; width: 0.75rem; height: 1rem; color: var(--gold-3); opacity: 0; }
.figure-arrow .icon { width: 100%; height: 100%; stroke-width: 2.5; }
@media (hover: hover) {
  a.figure-row:hover .figure-arrow { opacity: 1; }
}
.board li:first-child .figure, .board li:first-child time { color: var(--gold-3); }

.stream { position: relative; margin-top: 3.5rem; }
.filters { position: sticky; top: var(--header-h); z-index: 15; display: flex; justify-content: flex-end; margin: -0.875rem 0 -2.375rem; padding: 0.5rem 0; pointer-events: none; }
.filters::before { content: ""; position: absolute; z-index: -1; top: 0; bottom: 0; left: calc(50% - 50vw); right: calc(50% - 50vw); border-bottom: 1px solid transparent; pointer-events: none; }
.filters.stuck { pointer-events: auto; }
.filters.stuck::before { border-bottom-color: var(--line); background: rgb(247 245 240 / 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.filters ul { pointer-events: auto; display: flex; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
.filter { display: inline-flex; align-items: center; min-height: 2.25rem; padding: 0 1.125rem; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--line); color: var(--muted); font-size: 0.875rem; font-weight: 500; line-height: 1.3125rem; text-decoration: none; white-space: nowrap; }
.filter:hover { color: var(--ink); }
.filter:focus-visible { border-radius: 999px; }
.filter[aria-current="page"] { background: var(--ink); box-shadow: none; color: var(--white); }
.day + .day { margin-top: 1.375rem; }
.day-title { font-size: 1.375rem; font-weight: 800; line-height: 2.125rem; }
.rows { margin: 0.375rem 0 0; padding: 0; list-style: none; }
.row { position: relative; isolation: isolate; display: grid; grid-template-columns: 4.75rem 6.25rem minmax(0, 1fr) 10.375rem 10.625rem; align-items: center; padding: 1.375rem 0; }
.row::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: var(--wash); }
.row::before { content: ""; position: absolute; z-index: -1; inset: 0.5rem -1rem; border-radius: 0.875rem; background: var(--wash); opacity: 0; }
@media (hover: hover) {
  .row:hover::before { opacity: 1; }
  .row:hover .spark-end { transform: scale(1.75); }
  .row:hover code { background: var(--paper); box-shadow: inset 0 0 0 1px var(--line); }
}
.row:has(.row-link:focus-visible)::before { opacity: 1; outline: 3px solid var(--gold-6); }
.row-time { color: var(--muted); font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; }
.row-text { min-width: 0; padding-right: 1.75rem; }
.row-title { font-size: 1.1875rem; font-weight: 700; line-height: 1.8125rem; }
.row-link { color: var(--ink); text-decoration: none; }
.row-link:hover { color: var(--ink); }
.row-link::after { content: ""; position: absolute; inset: 0.5rem -1rem; border-radius: 0.875rem; }
.row-link:focus-visible { outline: none; }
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
.stream-body[aria-busy="true"] { opacity: 0.55; }

@media (max-width: 720px) {
  .top { display: block; margin-top: 0; }
  .hero { min-height: 0; padding: 1.75rem 1.25rem 3.0625rem 0; border-radius: 0 4.5rem 4.5rem 0; }
  .hero-kicker { gap: 0.25rem 0.625rem; font-size: 0.9375rem; }
  .hero-date { margin-left: 0.25rem; font-size: 0.75rem; line-height: 1.25rem; }
  .hero-source { margin-top: 1.5rem; }
  .hero-source .origin { min-height: 1.6875rem; }
  .hero-source .tile { width: 1rem; height: 1rem; border-radius: 0.25rem; }
  .hero-source .origin-name { font-size: 0.8125rem; line-height: 1.1875rem; }
  .hero-title { margin-top: 0.375rem; font-size: 1.625rem; line-height: 2.375rem; }
  .hero-summary { margin-top: 0.875rem; font-size: 0.9375rem; line-height: 1.625rem; }
  .hero-actions { margin-top: 2.375rem; gap: 0.625rem; }
  .hero-actions .read { min-width: 8.75rem; }
  .board { display: block; margin-top: 1.5rem; padding: 1.25rem 1.5rem 1.3125rem; border-radius: 1.75rem; }
  .board::after { content: none; }
  .board-title { padding-right: 0; font-size: 0.8125rem; line-height: 1.375rem; }
  .board .figure-count { display: none; }
  .figure-scroll, .top-panel .figure-scroll { margin: 0.25rem -0.375rem 0 0; contain: none; }
  .figure-scroll::before, .figure-scroll::after { top: 0; bottom: 0; height: auto; }
  .figure-scroll::before { left: 0; right: auto; width: 1.5rem; background: linear-gradient(to right, var(--ink), rgb(68 65 57 / 0)); }
  .figure-scroll::after { left: auto; right: 0; width: 2.25rem; background: linear-gradient(to left, var(--ink), rgb(68 65 57 / 0)); }
  .board .figure-list, .top-panel .board .figure-list { display: flex; gap: 0.3125rem; height: auto; max-height: none; padding: 0 0.5rem 0 0; overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; }
  .board .figure-list li { flex: 0 0 5.875rem; border-bottom: 0; }
  .figure-row { display: block; margin: 0; padding: 0.375rem 0 0.3125rem; border-radius: 0.5rem; }
  .board .figure { display: block; padding-right: 0; font-size: 1.5rem; line-height: 2rem; }
  .board .figure-label { display: block; margin-top: 0.125rem; overflow: hidden; color: var(--soft); font-size: 0.75rem; font-weight: 400; line-height: 1.25rem; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
  .board time, .figure-arrow { display: none; }
  .stream { margin-top: 2.25rem; }
  .filters { display: block; margin: -0.25rem calc(-1 * var(--gutter)) 1rem; padding: 0.5rem var(--gutter); border-bottom: 1px solid transparent; overflow-x: auto; scrollbar-width: none; pointer-events: auto; }
  .filters::before { content: none; }
  .filters.stuck { border-bottom-color: var(--line); background: rgb(247 245 240 / 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
  .filters::-webkit-scrollbar { display: none; }
  .day-title { font-size: 1.25rem; line-height: 2rem; }
  .rows { margin-top: 1.25rem; }
  .row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "tier time" "text text" "origin metric"; padding: 0 0 0.875rem; margin-bottom: 0.875rem; }
  .row::before, .row-link::after { inset: -0.5rem -0.75rem 0.375rem; }
  .row-time { grid-area: time; color: var(--soft); font-size: 0.8125rem; text-align: right; }
  .row-tier { grid-area: tier; }
  .row-text { grid-area: text; margin-top: 0.625rem; padding-right: 0; }
  .row-title { font-size: 1.0625rem; line-height: 1.625rem; }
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
