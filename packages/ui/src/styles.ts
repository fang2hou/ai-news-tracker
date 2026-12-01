// Served by the site as one static asset under a content hash, so it can be cached for a year.
export const stylesheet = `:root {
  --bg: #f7f5f0;
  --surface: #ffffff;
  --ink: #444139;
  --muted: #6a6455;
  --line: #d4d1c9;
  --gold: #aa8c40;
  --gold-ink: #685218;
  --highlight: #fdf7e8;
  --highlight-line: #eadcb4;
  --radius: 16px;
  --font-latin: Outfit, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --font: var(--font-latin);
  color-scheme: light;
}
:lang(ja) {
  --font: Outfit, "M PLUS 1p", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, system-ui, sans-serif;
}
:lang(zh) {
  --font: Outfit, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", system-ui, sans-serif;
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--font);
  font-size: 1rem;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
h1, h2, h3 { line-height: 1.25; margin: 0; font-weight: 600; letter-spacing: -0.01em; }
p { margin: 0; }
a { color: var(--gold-ink); text-underline-offset: 0.2em; }
a:hover { color: var(--ink); }
:focus-visible { outline: 3px solid var(--gold-ink); outline-offset: 3px; border-radius: 4px; }
main:focus { outline: none; }
.wrap { width: 100%; max-width: 72rem; margin: 0 auto; padding-inline: 1.25rem; }
@media (min-width: 48rem) { .wrap { padding-inline: 2.5rem; } }

.skip-link {
  position: absolute;
  left: 1rem;
  top: -100%;
  z-index: 10;
  padding: 0.5rem 1rem;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.skip-link:focus { top: 1rem; }

.site-header { background: var(--surface); border-bottom: 1px solid var(--line); }
.header-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 2rem; min-height: 4.5rem; }
.brand { display: inline-flex; align-items: center; gap: 0.75rem; color: var(--ink); text-decoration: none; font-weight: 600; font-size: 1.375rem; padding: 0.875rem 0; }
.brand-mark { width: 2.25rem; height: 2.25rem; flex: none; }
.site-nav ul { display: flex; gap: 2rem; margin: 0; padding: 0; list-style: none; }
.site-nav a { display: inline-block; padding: 1.375rem 0.25rem; color: var(--muted); text-decoration: none; border-bottom: 3px solid transparent; }
.site-nav a:hover { color: var(--ink); }
.site-nav a[aria-current="page"] { color: var(--ink); font-weight: 600; border-bottom-color: var(--gold); }
@media (max-width: 40rem) {
  .header-inner { display: block; }
  .site-nav ul { gap: 1.5rem; }
  .site-nav a { padding: 0.625rem 0.25rem 0.75rem; }
}

main { display: block; padding-top: 2.5rem; padding-bottom: 4rem; }
@media (min-width: 48rem) { main { padding-top: 3rem; } }

.page-head { margin-bottom: 2rem; }
.page-head h1 { font-size: clamp(2.25rem, 6vw, 3.5rem); font-weight: 600; letter-spacing: -0.02em; }
.lede { margin-top: 0.75rem; color: var(--muted); font-size: 1.125rem; }

.timeline { list-style: none; margin: 0; padding: 0; }
.timeline > li { border-top: 1px solid var(--line); }
.timeline > li:first-child { border-top: 0; }
.timeline > li.lead + li { border-top: 0; }
.timeline > li.lead { margin-bottom: 2.5rem; }
.card { padding: 1.5rem 0; }
.card-title { font-size: 1.25rem; font-weight: 500; }
.card-title a { color: var(--ink); text-decoration: none; }
.card-title a:hover { color: var(--gold-ink); text-decoration: underline; }
.card-summary { margin-top: 0.375rem; color: var(--muted); }
.card-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 1rem; margin-top: 0.75rem; color: var(--muted); font-size: 0.875rem; }
.card-featured {
  padding: 2rem 1.5rem;
  background: var(--highlight);
  border: 1px solid var(--highlight-line);
  border-radius: var(--radius);
}
@media (min-width: 48rem) { .card-featured { padding: 2.25rem 2rem; } }
.card-featured .card-title { font-size: clamp(1.75rem, 4.5vw, 2.75rem); font-weight: 600; letter-spacing: -0.02em; }
.card-featured .card-summary { margin-top: 1rem; color: var(--ink); font-size: 1.125rem; max-width: 46rem; }
.card-featured .card-meta { margin-top: 1.25rem; }

.tier { display: inline-flex; align-items: center; gap: 0.5rem; color: var(--gold-ink); font-weight: 500; font-size: 0.875rem; }
.tier::before { content: ""; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--gold); }
.tier-1::before { background: transparent; border: 1.5px solid var(--gold); }
.tier-3::before { width: 0.625rem; height: 0.625rem; box-shadow: 0 0 0 3px var(--highlight-line); }

.pager { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1rem; margin-top: 2rem; padding-top: 1.5rem; border-top: 1px solid var(--line); }
.button {
  display: inline-block;
  padding: 0.625rem 1.25rem;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 10px;
  text-decoration: none;
  font-weight: 500;
}
.button:hover { border-color: var(--gold); color: var(--gold-ink); }
.empty { padding: 3rem 1.5rem; text-align: center; color: var(--muted); background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); }

.back { display: inline-block; margin-bottom: 1.5rem; font-weight: 500; text-decoration: none; }
.back:hover { text-decoration: underline; }
.back::before { content: "‹"; margin-right: 0.5rem; }
.entry-head { padding-bottom: 2rem; margin-bottom: 2rem; border-bottom: 1px solid var(--line); }
.entry-head h1 { margin-top: 0.75rem; font-size: clamp(2rem, 5.5vw, 3.25rem); letter-spacing: -0.02em; max-width: 48rem; }
.entry-meta { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; margin: 1.25rem 0 0; color: var(--muted); }
.entry-meta div { display: flex; gap: 0.5rem; }
.entry-meta dt { font-weight: 500; }
.entry-meta dd { margin: 0; }
.entry-body { display: grid; gap: 2.5rem; }
@media (min-width: 60rem) { .entry-body { grid-template-columns: minmax(0, 1fr) 22rem; gap: 3rem; align-items: start; } }
.entry-main { display: grid; gap: 2.5rem; min-width: 0; }
.insight { padding: 1.5rem; background: var(--highlight); border: 1px solid var(--highlight-line); border-radius: var(--radius); }
.insight h2 { display: flex; align-items: center; gap: 0.75rem; font-size: 1.375rem; }
.insight h2::before { content: ""; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--gold); flex: none; }
.insight p { margin-top: 0.75rem; font-size: 1.125rem; line-height: 1.75; }
.block h2 { font-size: 1.5rem; margin-bottom: 1rem; }
.block > p { margin-bottom: 1rem; }
.points, .stances { list-style: none; margin: 0; padding: 0; display: grid; gap: 1.25rem; }
.points li { position: relative; padding-left: 1.25rem; display: grid; gap: 0.125rem; }
.points li::before { content: ""; position: absolute; left: 0; top: 0.7em; width: 0.375rem; height: 0.375rem; border-radius: 50%; background: var(--gold); }
.point-label { font-weight: 600; }
.point-note { color: var(--muted); font-size: 0.9375rem; }
.stance { padding: 1.25rem; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
.stance-label { display: block; font-weight: 600; margin-bottom: 0.25rem; }
blockquote { margin: 0.75rem 0 0; padding-left: 1rem; border-left: 3px solid var(--gold); color: var(--muted); }
.block-quote figure { margin: 0; }
.block-quote blockquote { margin: 0; font-size: 1.125rem; color: var(--ink); }
.block-quote figcaption { margin-top: 0.5rem; padding-left: 1rem; color: var(--muted); font-size: 0.875rem; }
.sources { padding: 1.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); }
.sources h2 { font-size: 1.375rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--line); }
.sources ul { list-style: none; margin: 0; padding: 0; }
.sources li { border-bottom: 1px solid var(--line); }
.sources li:last-child { border-bottom: 0; }
.source-link { display: block; padding: 0.875rem 0; color: var(--ink); text-decoration: none; }
.source-link:hover .source-name { color: var(--gold-ink); text-decoration: underline; }
.source-name { display: block; font-weight: 500; }
.source-name::after { content: " ↗"; color: var(--gold-ink); }
.source-host { display: block; color: var(--muted); font-size: 0.875rem; }
.attribution { color: var(--muted); }

.status-ok { display: flex; align-items: center; gap: 0.875rem; padding: 1.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); font-size: 1.125rem; }
.status-ok::before { content: ""; width: 0.75rem; height: 0.75rem; border-radius: 50%; background: var(--gold); box-shadow: 0 0 0 4px var(--highlight-line); flex: none; }
.incidents { list-style: none; margin: 0; padding: 0; display: grid; gap: 1.25rem; }
.incident-source { padding: 1.5rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); }
.incident-source h2 { font-size: 1.25rem; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 500; }
.incident-source ul { list-style: none; margin: 0.75rem 0 0; padding: 0; }
.incident { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; padding: 0.75rem 0; border-top: 1px solid var(--line); }
.incident-stage { font-weight: 600; min-width: 6rem; }
.incident-since { color: var(--muted); }
code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.875em; padding: 0.125rem 0.375rem; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; }

.error-page { max-width: 40rem; padding: 2rem 0; }
.error-page h1 { font-size: clamp(1.75rem, 5vw, 2.5rem); }
.error-page p { margin-top: 1.5rem; }

.site-footer { border-top: 1px solid var(--line); }
.site-footer p { padding: 1.5rem 0 2.5rem; color: var(--muted); font-size: 0.875rem; }

@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
`;

// The components only source pages use. The site appends this to the stylesheet only when a
// source mounts a page, so a site without one serves exactly the stylesheet above.
export const pageStylesheet = `
.page-meta { margin-top: 0.5rem; color: var(--muted); font-size: 0.9375rem; }
.notice { margin-bottom: 1.5rem; padding: 1rem 1.25rem; background: var(--highlight); border: 1px solid var(--highlight-line); border-left: 4px solid var(--gold); border-radius: 12px; }

.badge { display: inline-block; padding: 0 0.625rem; border: 1px solid var(--line); border-radius: 999px; background: var(--bg); color: var(--ink); font-size: 0.8125rem; font-weight: 500; line-height: 1.75; white-space: nowrap; }
.badge-strong { background: var(--highlight); border-color: var(--highlight-line); color: var(--gold-ink); }
.badge-muted { background: transparent; color: var(--muted); }
.badge-alert { background: #fbeee9; border-color: #e7c3b6; color: #8a2f17; }

.data-table-wrap { overflow-x: auto; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); }
.data-table { width: 100%; border-collapse: collapse; font-size: 0.9375rem; line-height: 1.5; }
.data-table caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.data-table th, .data-table td { padding: 0.875rem 1rem; text-align: left; vertical-align: top; border-top: 1px solid var(--line); }
.data-table thead th { border-top: 0; color: var(--muted); font-size: 0.8125rem; font-weight: 600; white-space: nowrap; }
.data-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.data-table td.lead { min-width: 16rem; font-weight: 500; }
.data-table td.lead a { color: var(--ink); text-decoration: none; }
.data-table td.lead a:hover { color: var(--gold-ink); text-decoration: underline; }
.cell-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.375rem; justify-items: start; }
.cell-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.375rem; }
.cell-note { display: block; margin-top: 0.25rem; color: var(--muted); font-size: 0.8125rem; font-weight: 400; }
.sparkline { display: inline-block; vertical-align: middle; color: var(--gold-ink); line-height: 0; }
.sparkline svg { display: block; overflow: visible; }
.sparkline-empty { color: var(--muted); font-size: 0.8125rem; line-height: 1.5; }
.section-head { margin: 2.5rem 0 1rem; }
.section-head h2 { font-size: 1.25rem; }
.section-head p { margin-top: 0.375rem; color: var(--muted); }
@media (max-width: 47.99rem) {
  .data-table-wrap { overflow: visible; background: none; border: 0; border-radius: 0; }
  .data-table, .data-table tbody, .data-table tr, .data-table td { display: block; width: 100%; }
  .data-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .data-table tr { margin-bottom: 1rem; padding: 0.75rem 1rem; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
  .data-table td, .data-table td.num { position: relative; padding: 0.375rem 0 0.375rem 7.25rem; border-top: 0; text-align: left; white-space: normal; }
  .data-table td::before { content: attr(data-label); position: absolute; left: 0; top: 0.5rem; width: 6.5rem; color: var(--muted); font-size: 0.8125rem; font-weight: 500; line-height: 1.5; }
  .data-table td.lead { min-width: 0; margin-bottom: 0.375rem; padding: 0.25rem 0 0.625rem; border-bottom: 1px solid var(--line); font-size: 1.0625rem; }
  .data-table td.lead::before { content: none; }
  .data-table .badge { max-width: 100%; white-space: normal; border-radius: 0.75rem; }
}
`;
