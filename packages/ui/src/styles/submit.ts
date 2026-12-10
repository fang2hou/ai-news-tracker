// The submission page: the form card, the criteria, the recent list with its status cards, the
// fields, score bars and bands they are built from, and the side panel. The side panel runs on to
// the right edge of the window through a box-shadow clipped to its right: unlike a box, a shadow
// never makes the page wider, so nothing can scroll the page sideways.
export const submit = `.submit-grid { display: grid; grid-template-columns: minmax(0, 720fr) minmax(0, 420fr); column-gap: 3.75rem; align-items: start; margin-top: 3.25rem; }
.submit-main { min-width: 0; }

.form-card { padding: 2rem; border-radius: 1.75rem; background: var(--white); }
.form-card .notice { margin: 0 0 1.5rem; }
.field + .field { margin-top: 1.5rem; }
.field label { display: block; font-size: 0.875rem; font-weight: 700; line-height: 1.375rem; }
.field input, .field textarea { display: block; width: 100%; margin-top: 0.5rem; padding: 0.8125rem 1.25rem; border: 1px solid var(--line); border-radius: 0.875rem; background: var(--paper); color: var(--ink); font: inherit; font-size: 0.9375rem; line-height: 1.5rem; }
.field textarea { min-height: 7.25rem; resize: vertical; }
.field input[type="url"] { font-family: var(--font-latin); }
.field ::placeholder { color: var(--soft); opacity: 1; }
.field :is(input, textarea):focus-visible { outline: none; border-color: var(--gold-6); box-shadow: 0 0 0 3px var(--gold-2); }
.field [aria-invalid="true"] { border-color: #b4532a; }
.field-error { margin-top: 0.5rem; color: #8a2f17; font-size: 0.8125rem; line-height: 1.375rem; }
.post-form .pill-primary { min-height: 3rem; border: 0; cursor: pointer; font: inherit; font-size: 0.9375rem; font-weight: 700; }
.form-card .post-form > .pill-primary { margin-top: 2rem; padding: 0 2.75rem; }
.post-form-block .pill-primary { width: 100%; min-height: 2.75rem; }

.submit-section { margin-top: 2.75rem; }
.section-title { color: var(--deep); font-size: 0.9375rem; font-weight: 700; line-height: 1.5rem; }
.dot-list { margin: 0.625rem 0 0; padding: 0; list-style: none; }
.dot-list li { position: relative; padding-left: 1.375rem; font-size: 0.9375rem; line-height: 1.75rem; }
.dot-list li + li { margin-top: 0.375rem; }
.dot-list li::before { content: ""; position: absolute; left: 0.125rem; top: 0.6875rem; width: 6px; height: 6px; border-radius: 50%; background: var(--gold-6); }

.recent-list { margin: 0.625rem 0 0; padding: 0.625rem 0 0; list-style: none; border-top: 2px solid var(--ink); }
.recent-row { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 1.5rem; align-items: center; padding: 1.375rem 0 0.75rem; border-bottom: 1px solid var(--wash); scroll-margin-top: calc(var(--sticky-top) + 1rem); }
.recent-row:last-child { border-bottom: 0; }
.recent-current::before { content: ""; position: absolute; z-index: 0; inset: 0.375rem -0.75rem; border-radius: 0.875rem; background: var(--gold-1); pointer-events: none; }
.recent-current > * { position: relative; z-index: 1; }
.recent-title { font-size: 1rem; font-weight: 700; line-height: 1.625rem; }
.recent-title a { color: var(--ink); text-decoration: underline transparent; }
.recent-title a:hover { text-decoration-color: currentColor; }
.recent-meta { display: flex; flex-wrap: wrap; gap: 0 1rem; margin-top: 0.375rem; font-size: 0.8125rem; line-height: 1.375rem; }
.recent-by { font-weight: 500; }
.recent-meta time { color: var(--soft); }

.status { position: relative; justify-self: end; }
.status-toggle { position: relative; }
.status-toggle > summary { display: inline-flex; align-items: center; justify-content: center; min-width: 5.5rem; min-height: 1.75rem; padding: 0 0.875rem; border-radius: 999px; font-size: 0.8125rem; font-weight: 700; line-height: 1.25rem; list-style: none; cursor: pointer; white-space: nowrap; user-select: none; }
.status-toggle > summary::-webkit-details-marker { display: none; }
.status-declined summary { background: var(--ink); color: var(--white); }
.status-published summary { background: var(--gold-2); color: var(--deep); }
.status-waiting summary, .status-reviewing summary { background: var(--wash); color: var(--muted); }
.status-card { display: none; position: absolute; z-index: 10; top: calc(100% + 0.625rem); right: 0; width: min(28.75rem, calc(100vw - 2 * var(--gutter)), var(--status-max-width, 50vw)); max-height: var(--status-max-height, none); overflow-y: auto; padding: 1.75rem; border: 1px solid var(--line); border-radius: 1.5rem; background: var(--white); text-align: left; cursor: auto; }
.status:has(:focus-visible) .status-card, .status-toggle[open] + .status-card { display: block; }
.status.above .status-card { top: auto; bottom: calc(100% + 0.625rem); }
.status-toggle::before { content: ""; display: none; position: absolute; top: 100%; left: 0; right: 0; height: 0.75rem; }
.status-toggle::after { content: ""; display: none; position: absolute; z-index: 11; top: calc(100% + 0.25rem); left: 50%; width: 0.75rem; height: 0.75rem; border-top: 1px solid var(--line); border-left: 1px solid var(--line); border-radius: 2px 0 0 0; background: var(--white); transform: translateX(-50%) rotate(45deg); }
.status:has(:focus-visible) .status-toggle::before, .status:has(:focus-visible) .status-toggle::after, .status-toggle[open]::before, .status-toggle[open]::after { display: block; }
@media (hover: hover) {
  .status:hover .status-card, .status:hover .status-toggle::before, .status:hover .status-toggle::after { display: block; }
}
.status.above .status-toggle::before { top: auto; bottom: 100%; }
.status.above .status-toggle::after { top: auto; bottom: calc(100% + 0.25rem); transform: translateX(-50%) rotate(225deg); }
.status:is(.dismissed, .offscreen) .status-card, .status:is(.dismissed, .offscreen) .status-toggle::before, .status:is(.dismissed, .offscreen) .status-toggle::after { display: none; }
.status.measuring .status-card { display: block; visibility: hidden; }
.card-title { font-size: 1.0625rem; font-weight: 800; line-height: 1.75rem; }
.card-reason { margin-top: 0.25rem; color: var(--muted); font-size: 0.875rem; line-height: 1.5rem; }
.card-title + .card-reason { margin-top: 0.25rem; }
.card-rows { display: grid; gap: 0.875rem; margin: 1.25rem 0 0; }
.score-row { display: grid; grid-template-columns: 8.25rem minmax(0, 1fr); align-items: center; column-gap: 0.75rem; }
.score-row dt { font-size: 0.8125rem; font-weight: 700; line-height: 1.375rem; }
.score-row dd { display: flex; align-items: center; gap: 0.75rem; min-width: 0; margin: 0; }
.score-bar { display: inline-flex; flex: none; gap: 4px; }
.score-bar i { display: block; width: 18px; height: 6px; border-radius: 3px; background: var(--wash); }
.score-bar i.on { background: var(--gold-6); }
.score-value { flex: none; width: 0.75rem; font-size: 0.875rem; font-weight: 600; line-height: 1.375rem; }
.score-why { min-width: 0; color: var(--muted); font-size: 0.75rem; line-height: 1.375rem; }
.score-band { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 1.25rem; margin-top: 1.5rem; padding: 0.875rem 1.25rem; border-radius: 0.875rem; background: var(--paper); }
.score-band-label { font-size: 0.8125rem; font-weight: 700; line-height: 1.375rem; }
.score-band-value { font-size: 1.25rem; font-weight: 600; line-height: 1.75rem; }
.score-band-bar { margin-left: auto; color: var(--muted); font-size: 0.75rem; line-height: 1.25rem; }
.status-card .post-form { margin-top: 1rem; }

.side-panel { position: relative; padding: 2.5rem 0 2.75rem 2.75rem; border-radius: 2.5rem 0 0 2.5rem; background: var(--ink); color: var(--white); box-shadow: 0 0 0 100vw var(--ink); clip-path: inset(0 -100vw 0 0 round 2.5rem 0 0 2.5rem); }
.side-title { color: var(--gold-3); font-size: 1.375rem; font-weight: 800; line-height: 2.125rem; }
.side-lede { margin-top: 0.625rem; font-size: 0.875rem; line-height: 1.625rem; }
.code-block { margin: 1.5rem 0 0; padding: 1rem 1.25rem; overflow-x: auto; border-radius: 1rem; background: var(--ink-pressed); color: var(--gold-2); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.8125rem; line-height: 1.4375rem; white-space: pre-wrap; overflow-wrap: anywhere; }
.code-block code { margin: 0; padding: 0; background: none; font: inherit; line-height: inherit; }
.pill-copy { margin-top: 1rem; min-height: 2.25rem; padding: 0 1.5rem; border: 0; background: var(--gold-3); color: var(--ink); cursor: pointer; font: inherit; font-size: 0.8125rem; font-weight: 700; }
.pill-copy:hover, .pill-copy.copied { background: var(--gold-2); }
.side-subtitle { margin-top: 2rem; color: var(--gold-3); font-size: 0.875rem; font-weight: 700; line-height: 1.5rem; }
.name-list { margin: 0.875rem 0 0; }
.name-list div { display: grid; grid-template-columns: 11.625rem minmax(0, 1fr); column-gap: 0.75rem; padding: 0.5rem 0; }
.name-list dt { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.8125rem; line-height: 1.5rem; }
.name-list dd { margin: 0; color: var(--soft); font-size: 0.8125rem; line-height: 1.5rem; }

@supports (corner-shape: squircle) {
  .form-card { corner-shape: squircle; border-radius: 2.625rem; }
  .code-block { corner-shape: squircle; border-radius: 1.5rem; }
  .status-card { corner-shape: squircle; border-radius: 2.25rem; }
  .field input, .field textarea, .score-band { corner-shape: squircle; border-radius: 1.3125rem; }
}

@media (max-width: 720px) {
  .submit-grid { display: block; margin-top: 1.75rem; }
  .form-card { padding: 1.5rem 1.25rem; border-radius: 1.5rem; }
  .form-card .post-form > .pill-primary { width: 100%; }
  .submit-section { margin-top: 2.25rem; }
  .side-panel { margin-top: 2.25rem; padding: 1.75rem 1.5rem 2rem; border-radius: 1.75rem; }
  .side-panel { box-shadow: none; clip-path: none; }
  .name-list div { grid-template-columns: minmax(0, 1fr); padding: 0.375rem 0; }
  .recent-row { grid-template-columns: minmax(0, 1fr); row-gap: 0.625rem; }
  .status { justify-self: start; }
  .status-card { left: 0; right: auto; width: min(28.75rem, calc(100vw - 2 * var(--gutter)), var(--status-max-width, 100vw)); }
  .score-row { grid-template-columns: minmax(0, 1fr); row-gap: 0.25rem; }
}
`;
