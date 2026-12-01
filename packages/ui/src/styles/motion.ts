// Motion answers an action or plays once when a page opens. Every resting style is the final
// state and the keyframes give only where a motion starts, so a page with reduced motion, or
// without the script, is complete.
export const motion = `@media (prefers-reduced-motion: no-preference) {
  .button-external { transition: transform 80ms ease-out, background-color 80ms ease-out; }
  .button-external:active { transform: scale(0.98); }
  .button-label, .button-external .icon { transition: transform 180ms ease-out, opacity 180ms ease-out; }
  .button-external .icon { transform: translateX(0.75rem); }
  .button-external:hover .icon, .button-external:focus-visible .icon { transform: none; }

  .row::before { transition: opacity 120ms ease-out; }
  .spark-end { transition: transform 120ms ease-out; }

  .spark-line { stroke-dasharray: 1 1; animation: spark-draw 600ms ease-out backwards; }
  .spark-end { animation: spark-end 160ms ease-out 520ms backwards; }
  .spark-wait .spark-line { animation: none; stroke-dashoffset: 1; }
  .spark-wait .spark-end { animation: none; opacity: 0; }

  .hero { animation: from-left 480ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards; }
  .board { animation: from-right 480ms cubic-bezier(0.2, 0.8, 0.2, 1) 80ms backwards; }

  .row .signal i, .hero-kicker .signal i { transform-origin: bottom; animation: bar-rise 240ms ease-out backwards; }
  .row .signal i:nth-child(2), .hero-kicker .signal i:nth-child(2) { animation-delay: 60ms; }
  .row .signal i:nth-child(3), .hero-kicker .signal i:nth-child(3) { animation-delay: 120ms; }

  .status:is(:hover, :focus-within) .status-card, .status-toggle[open] + .status-card { animation: card-rise 160ms ease-out backwards; }
  .status:hover:not(:focus-within) .status-toggle:not([open]) + .status-card { animation-delay: 150ms; }
  .recent-row::before { transition: opacity 120ms ease-out; }
  .field :is(input, textarea) { transition: border-color 120ms ease-out, box-shadow 120ms ease-out; }
  .post-form .pill-primary { transition: transform 80ms ease-out, background-color 80ms ease-out; }
  .post-form .pill-primary:active { transform: scale(0.98); }
  .pill-copy { transition: transform 80ms ease-out, background-color 120ms ease-out; }
  .pill-copy:active { transform: scale(0.98); }
  .submit-page > .edge-title { animation: from-left 480ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards; }
  .side-panel { animation: from-right 480ms cubic-bezier(0.2, 0.8, 0.2, 1) 80ms backwards; }

  .filter[aria-current="page"] { view-transition-name: filter-current; }
  @view-transition { navigation: auto; }
}
::view-transition-old(root), ::view-transition-new(root) { animation: none; }
::view-transition-group(filter-current) { animation-duration: 200ms; animation-timing-function: ease-out; }
@keyframes spark-draw { from { stroke-dashoffset: 1; } }
@keyframes spark-end { from { opacity: 0; transform: scale(0); } }
@keyframes from-left { from { transform: translateX(-100vw); } }
@keyframes from-right { from { transform: translateX(100vw); } }
@keyframes bar-rise { from { transform: scaleY(0.2); } }
@keyframes card-rise { from { opacity: 0; transform: translateY(6px); visibility: hidden; } }
`;
