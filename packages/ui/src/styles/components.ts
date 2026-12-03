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
.tile { --tile-size: 1.375rem; position: relative; display: block; flex: none; width: var(--tile-size); height: var(--tile-size); overflow: hidden; border-radius: calc(var(--tile-size) / 4); background: var(--wash); box-shadow: inset 0 0 0 1px var(--line); }
.tile:has(img) { background: var(--white); }
.tile img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
.tile img::after { content: ""; position: absolute; inset: 0; background: var(--wash); box-shadow: inset 0 0 0 1px var(--line); }
.origin-name { overflow: hidden; color: var(--ink); font-family: var(--font-latin); font-size: 0.875rem; font-weight: 500; line-height: 1.375rem; text-overflow: ellipsis; white-space: nowrap; }

.sparkline { display: inline-block; vertical-align: middle; line-height: 0; }
.sparkline > svg { display: block; overflow: visible; }
.sparkline-strong { color: var(--gold-6); }
.sparkline-normal { color: var(--gold-5); }
.sparkline-quiet { color: var(--soft); }
.spark-under { color: var(--soft); }
.spark-threshold { color: var(--soft); opacity: 0.5; }
.sparkline-empty { color: var(--soft); font-size: 0.8125rem; line-height: 1.5; }
.spark-end { transform-box: fill-box; transform-origin: center; }

.pill { display: inline-flex; align-items: center; justify-content: center; min-height: 2.25rem; padding: 0 1.125rem; border-radius: 999px; font-size: 0.875rem; font-weight: 500; line-height: 1.3125rem; text-decoration: none; white-space: nowrap; }
.pill-primary { min-height: 2.75rem; padding: 0 2.25rem; background: var(--ink); color: var(--gold-2); font-size: 0.9375rem; font-weight: 700; }
.pill-primary:hover { background: var(--ink-pressed); color: var(--gold-2); }
.pill-outline { background: var(--paper); color: var(--ink); box-shadow: inset 0 0 0 1px var(--line); }
.pill-outline:hover { color: var(--ink); box-shadow: inset 0 0 0 1px var(--gold-5); }

.read-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin: 0; }
.read { display: inline-flex; align-items: center; justify-content: center; min-height: 2.75rem; padding: 0 1.5rem; border-radius: 999px; color: var(--ink); font-size: 0.9375rem; font-weight: 700; line-height: 1.4375rem; text-align: center; text-decoration: none; }
.read:hover { color: var(--ink); }
.read:focus-visible { border-radius: 999px; }
.read-short { display: none; }
.read-inside, .read-inside:hover { color: var(--white); }
.read-inside { background: var(--ink); }
.read-original { background: var(--gold-wash); }
.read-original-strong { background: var(--gold-3); }
.read-discussion { background: var(--wash); }
@media (hover: hover) {
  .read-inside:hover { background: var(--reading-warm); }
  .read-original:hover { background: var(--reading-light); }
  .read-original-strong:hover { background: var(--gold-4); }
  .read-discussion:hover { background: var(--line); }
}

@supports (corner-shape: squircle) {
  .tile, .brand-mark { corner-shape: squircle; }
  .tile { border-radius: calc(var(--tile-size) * 4 / 11); }
  .brand-mark { border-radius: 0.8125rem; }
}
`;
