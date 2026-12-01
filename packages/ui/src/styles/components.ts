// The shared components: the signal mark, the origin tile, the line, buttons and pills.
export const components = `.signal { --on: var(--gold-6); --off: var(--line); display: inline-flex; align-items: flex-end; gap: 3px; height: 18px; flex: none; }
.signal i { display: block; width: 4px; border-radius: 2px; background: var(--off); }
.signal i:nth-child(1) { height: 8px; }
.signal i:nth-child(2) { height: 13px; }
.signal i:nth-child(3) { height: 18px; }
.signal-1 i:nth-child(1), .signal-2 i:nth-child(-n + 2), .signal-3 i { background: var(--on); }
.on-gold .signal { --on: var(--deep); --off: var(--gold-5); }
.tier { display: inline-flex; align-items: center; gap: 0.75rem; white-space: nowrap; }
.tier-label { color: var(--muted); font-size: 0.8125rem; font-weight: 700; line-height: 1.5rem; }
.tier-3 .tier-label { color: var(--deep); }

.origin { display: inline-flex; align-items: center; gap: 0.5rem; min-width: 0; }
.tile { position: relative; display: block; flex: none; width: 1.375rem; height: 1.375rem; overflow: hidden; border-radius: 0.34375rem; background: var(--wash); box-shadow: inset 0 0 0 1px var(--line); }
.tile:has(img) { background: var(--white); }
.tile img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
.tile img::after { content: ""; position: absolute; inset: 0; background: var(--wash); box-shadow: inset 0 0 0 1px var(--line); }
.origin-name { overflow: hidden; color: var(--ink); font-family: var(--font-latin); font-size: 0.875rem; font-weight: 500; line-height: 1.375rem; text-overflow: ellipsis; white-space: nowrap; }

.sparkline { display: inline-block; vertical-align: middle; line-height: 0; }
.sparkline svg { display: block; overflow: visible; }
.sparkline-strong { color: var(--gold-6); }
.sparkline-normal { color: var(--gold-5); }
.sparkline-quiet { color: var(--soft); }
.sparkline-empty { color: var(--soft); font-size: 0.8125rem; line-height: 1.5; }
.spark-end { transform-box: fill-box; transform-origin: center; }

.pill { display: inline-flex; align-items: center; justify-content: center; min-height: 2.25rem; padding: 0 1.125rem; border-radius: 999px; font-size: 0.875rem; font-weight: 500; line-height: 1.3125rem; text-decoration: none; white-space: nowrap; }
.pill-primary { min-height: 2.75rem; padding: 0 2.25rem; background: var(--ink); color: var(--gold-2); font-size: 0.9375rem; font-weight: 700; }
.pill-primary:hover { background: var(--ink-pressed); color: var(--gold-2); }
.pill-outline { background: var(--paper); color: var(--ink); box-shadow: inset 0 0 0 1px var(--line); }
.pill-outline:hover { color: var(--ink); box-shadow: inset 0 0 0 1px var(--gold-5); }

.button-external { position: relative; display: flex; align-items: center; justify-content: center; min-height: 3.5rem; padding: 0 3.5rem; border-radius: 999px; background: var(--ink); color: var(--gold-2); font-size: 1.0625rem; font-weight: 700; line-height: 1.5rem; text-decoration: none; }
.button-external:hover, .button-external:focus-visible { color: var(--gold-2); }
.button-external:active { background: var(--ink-pressed); }
.button-label { display: block; }
.button-external .icon { position: absolute; top: calc(50% - 0.53125rem); right: calc(50% - 4.5rem); width: 1.0625rem; height: 1.0625rem; opacity: 0; }
.button-external:hover .button-label, .button-external:focus-visible .button-label { transform: translateX(-0.75rem); }
.button-external:hover .icon, .button-external:focus-visible .icon { opacity: 1; }

@supports (corner-shape: squircle) {
  .tile, .brand-mark { corner-shape: squircle; border-radius: 0.5rem; }
  .brand-mark { border-radius: 0.8125rem; }
}
`;
