// The entry page: the edge label, the document's blocks, and the rail with the reasons.
export const entry = `.edge-label { position: relative; justify-self: start; display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 2rem; min-height: 3.5rem; margin-top: 1.25rem; padding: 0.875rem 3.5rem 0.875rem 0; border-radius: 0 999px 999px 0; background: var(--gold-4); color: var(--deep); }
.edge-label::before { content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 100vw; background: var(--gold-4); }
.edge-label .tier-label { color: var(--deep); font-size: 0.9375rem; line-height: 1.625rem; }
.edge-label .origin-name { font-size: 0.9375rem; }
.edge-label .origin + .edge-figure { margin-left: -0.75rem; }
.edge-figure { font-size: 0.9375rem; font-weight: 600; line-height: 1.625rem; }

.entry-grid { display: grid; grid-template-columns: minmax(0, 50rem) 19rem; grid-template-areas: "head rail" "body rail"; justify-content: space-between; column-gap: 3rem; margin-top: 2.5rem; }
.entry-head { grid-area: head; min-width: 0; }
.entry-rail { grid-area: rail; align-self: start; }
.entry-body { grid-area: body; min-width: 0; }
.entry-title { font-size: 2.75rem; font-weight: 800; line-height: 3.875rem; }
.entry-time, .entry-attribution { margin-top: 0.875rem; color: var(--soft); font-size: 0.875rem; line-height: 1.5rem; }
.entry-attribution { margin-top: 0.25rem; }

.block { margin-top: 3.25rem; }
.block-summary { margin-top: 2.25rem; }
.block h2 { color: var(--deep); font-size: 0.9375rem; font-weight: 700; line-height: 1.5rem; }
.entry-summary { margin-top: 0.625rem; font-size: 1.25rem; line-height: 2.375rem; }
.points { display: grid; gap: 2.625rem; margin: 1.125rem 0 0; padding: 0; list-style: none; }
.points li { display: block; }
.points-labelled li { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); column-gap: 1.25rem; align-items: start; }
.point-label { display: flex; align-items: center; justify-content: center; min-height: 1.75rem; margin-top: 0.125rem; border-radius: 999px; background: var(--wash); color: var(--ink); font-size: 0.8125rem; font-weight: 700; line-height: 1.25rem; text-align: center; }
.point-label:empty { visibility: hidden; }
.point-label-strong { background: var(--ink); color: var(--white); }
.point-text { font-size: 1.1875rem; font-weight: 700; line-height: 2rem; }
.point-note { margin-top: 0.25rem; color: var(--muted); font-size: 0.9375rem; line-height: 1.625rem; }
.discussion-summary { margin-top: 0.625rem; font-size: 1rem; line-height: 1.875rem; }
.stances { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); gap: 1rem; margin: 1.5rem 0 0; padding: 0; list-style: none; }
.stance { padding: 1.5rem 1.75rem 1.75rem; border-radius: 1.5rem; background: var(--white); }
.stance-label { color: var(--muted); font-size: 0.875rem; font-weight: 700; line-height: 1.5rem; }
.stance:first-child .stance-label { color: var(--deep); }
.stance-text { margin-top: 0.5rem; font-size: 1rem; line-height: 1.875rem; }
.stance-quote, .block-quote blockquote { margin: 0.75rem 0 0; padding-left: 1rem; border-left: 3px solid var(--gold-4); color: var(--muted); }
.block-quote figure { margin: 0.75rem 0 0; }
.block-quote blockquote { margin: 0; color: var(--ink); font-size: 1.0625rem; line-height: 1.875rem; }
.block-quote figcaption { margin-top: 0.5rem; padding-left: 1.1875rem; color: var(--soft); font-size: 0.875rem; }

.rail-actions { display: grid; gap: 0.75rem; }
.rail-actions .read { min-height: 3.5rem; font-size: 1.0625rem; line-height: 1.625rem; }
.why { padding: 1.875rem 1.75rem 2.1875rem; border-radius: 1.75rem; background: var(--white); }
.rail-actions + .why { margin-top: 1.625rem; }
.why h2 { font-size: 1.0625rem; font-weight: 800; line-height: 1.75rem; }
.why > summary { display: block; list-style: none; }
.why > summary::-webkit-details-marker { display: none; }
.why dl { margin: 1.3125rem 0 0; }
.why-row { padding: 0.75rem 0; border-bottom: 1px solid var(--wash); }
.why-row:first-child { padding-top: 0; }
.why-row:last-child { padding-bottom: 0; border-bottom: 0; }
.why dt { color: var(--muted); font-size: 0.8125rem; line-height: 1.375rem; }
.why dd { display: flex; align-items: center; gap: 0.5625rem; margin: 0.125rem 0 0; font-size: 0.9375rem; font-weight: 500; line-height: 1.5rem; }
.why .icon { flex: none; width: 1.0625rem; height: 1.0625rem; color: var(--gold-6); }
.meter { display: flex; flex: 1 1 auto; align-items: center; gap: 0.5rem; width: 100%; height: 1.5rem; }
.meter i { display: block; flex: 0 1 2.75rem; min-width: 0; height: 0.4375rem; border-radius: 0.21875rem; background: var(--wash); }
.meter i.on { background: var(--gold-6); }

@supports (corner-shape: squircle) {
  .stance, .why { corner-shape: squircle; border-radius: 2.25rem; }
}

@media (max-width: 720px) {
  .edge-label { gap: 0.5rem 1.25rem; min-height: 3rem; margin-top: 0; padding: 0.625rem 2rem 0.625rem 0; }
  .entry-grid { grid-template-columns: minmax(0, 1fr); grid-template-areas: "head" "rail" "body"; margin-top: 1.75rem; }
  .entry-title { font-size: 1.75rem; line-height: 2.5rem; }
  .entry-rail { margin-top: 1.5rem; }
  .rail-actions + .why { margin-top: 1.25rem; }
  .why { padding-top: 1.5rem; padding-bottom: 1.5rem; }
  .why[open] { padding-bottom: 2.1875rem; }
  .why > summary { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin: -0.5rem -0.75rem; padding: 0.5rem 0.75rem; border-radius: 0.875rem; cursor: pointer; }
  .why > summary::after { content: ""; flex: none; width: 0.5rem; height: 0.5rem; margin: -0.25rem 0.25rem 0 0; border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(45deg); }
  .why[open] > summary::after { margin-top: 0.25rem; transform: rotate(-135deg); }
  .block-summary { margin-top: 2.5rem; }
  .entry-summary { font-size: 1.0625rem; line-height: 1.875rem; }
  .block { margin-top: 2.5rem; }
  .points { gap: 1.75rem; }
  .points-labelled li { grid-template-columns: minmax(0, 1fr); row-gap: 0.5rem; }
  .point-label { justify-self: start; padding: 0 0.875rem; }
  .point-label:empty { display: none; }
  .point-text { font-size: 1.0625rem; line-height: 1.75rem; }
}
`;
