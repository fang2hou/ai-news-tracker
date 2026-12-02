// Motion answers an action or plays once when a page opens. Every resting style is the final
// state and the keyframes give only where a motion starts, so a page with reduced motion, or
// without the script, is complete.
//
// Pages change through the browser's cross-document view transition: the header stays, the
// body fades out and the new one rises in. Elements present on both sides of a transition (the
// hero and the panel when a filter changes) stay put while the list cross-fades and the chosen
// filter slides. A page reached through a transition is marked `revealed` by the script before
// its first paint, so its own entrance does not play a second time.
export const motion = `@media (prefers-reduced-motion: no-preference) {
  .read { transition: background-color 200ms ease-out; }
  .page-scroll { transition: opacity 180ms ease-out; }
  .figure-scroll::before, .figure-scroll::after { transition: opacity 120ms ease-out; }
  .figure-arrow { transition: opacity 120ms ease-out; }

  .row::before { transition: opacity 120ms ease-out; }
  .spark-end { transition: transform 120ms ease-out; }

  .spark-line { stroke-dasharray: 1 1; animation: spark-draw 600ms ease-out backwards; }
  .spark-end { animation: spark-end 160ms ease-out 520ms backwards; }
  .spark-wait .spark-line { animation: none; stroke-dashoffset: 1; }
  .spark-wait .spark-end { animation: none; opacity: 0; }
  .sparkline-fit .spark-line { stroke-dasharray: none; animation: spark-reveal 600ms ease-out backwards; }
  .sparkline-fit.spark-wait .spark-line { animation: none; clip-path: inset(0 100% 0 0); }

  :root:not(.revealed) :is(.hero, .board, .submit-page > .edge-title, .form-card, .submit-section, .side-panel) { animation: rise 180ms ease-out backwards; }

  .row .signal i, .hero-kicker .signal i { transform-origin: bottom; animation: bar-rise 240ms ease-out backwards; }
  .row .signal i:nth-child(2), .hero-kicker .signal i:nth-child(2) { animation-delay: 60ms; }
  .row .signal i:nth-child(3), .hero-kicker .signal i:nth-child(3) { animation-delay: 120ms; }

  .status:is(:hover, :focus-within) .status-card, .status-toggle[open] + .status-card { animation: card-rise 160ms ease-out backwards; }
  .status:hover:not(:focus-within) .status-toggle:not([open]) + .status-card { animation-delay: 150ms; }
  .field :is(input, textarea) { transition: border-color 120ms ease-out, box-shadow 120ms ease-out; }
  .post-form .pill-primary { transition: transform 80ms ease-out, background-color 80ms ease-out; }
  .post-form .pill-primary:active { transform: scale(0.98); }
  .pill-copy { transition: transform 80ms ease-out, background-color 120ms ease-out; }
  .pill-copy:active { transform: scale(0.98); }

  @view-transition { navigation: auto; }
  .brand { view-transition-name: site-brand; }
  .site-nav { view-transition-name: site-nav; }
  main { view-transition-name: page-main; }
  .hero { view-transition-name: hero; }
  .board { view-transition-name: board; }
  .stream { view-transition-name: stream; }
  .filter[aria-current="page"] { view-transition-name: filter-current; }
  ::view-transition-group(*) { animation-duration: 180ms; animation-timing-function: ease-out; }
  ::view-transition-new(page-main), ::view-transition-new(hero):only-child, ::view-transition-new(board):only-child, ::view-transition-new(stream):only-child { animation-name: rise; }
}
::view-transition-old(root), ::view-transition-new(root) { animation: none; }
@keyframes spark-draw { from { stroke-dashoffset: 1; } }
@keyframes spark-reveal { from { clip-path: inset(0 100% 0 0); } }
@keyframes spark-end { from { opacity: 0; transform: scale(0); } }
@keyframes rise { from { opacity: 0; transform: translateY(4px); } }
@keyframes bar-rise { from { transform: scaleY(0.2); } }
@keyframes card-rise { from { opacity: 0; transform: translateY(6px); visibility: hidden; } }
`;
