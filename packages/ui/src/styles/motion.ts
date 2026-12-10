// Motion answers an action or plays once when a page opens. Every resting style is the final
// state and the keyframes give only where a motion starts, so a page with reduced motion, or
// without the script, is complete.
//
// Pages change through the browser's cross-document view transition: the header stays above
// everything, the body fades out and the new one rises in. Elements present on both sides of a
// transition stay put. Nothing is named at rest: a named element is a backdrop root and a
// stacking context, which would keep the header and the filters from blurring what is behind
// them, and a filter named for a page change would leave its dark group frozen in place. A page
// change names the page's parts only while it runs, and the filters merged into the header as one
// layer that fades above it. A page reached through a transition is marked `revealed` by the
// script before its first paint, so its own entrance, its signal bars and its sparklines do not
// play a second time.
//
// A timeline filter switches in place, in a same-document transition the script marks with
// `vt-filter`: only the chosen filter's dark background, the filter labels and the list take
// part, and only then are they named. The background slides sideways on a light spring, drawn by
// its transition group so its height and corners never scale, under the labels, which stay where
// they are. The list cross-fades where the new one lands, without moving or stretching, clipped
// by the script to the part of the screen the sticky bars leave visible. A new list too short to
// keep the filters where they are moves them, so the script marks that switch `vt-filter-move`
// as well: the whole bar is then one layer, background, labels and outlines moving and fading
// together, with its own motion held so the snapshots show where it starts and ends.
//
// A title followed between a list and its entry is named `entry-title` on both pages by the
// script, and glides and scales from one place to the other above the page but under the
// header. Each side keeps its own aspect ratio and only the group clips, so a title that wraps
// differently is never stretched; the old side fades out quickly to avoid a double image. On a
// narrow screen the header itself is never named: that would make it the containing block of
// the navigation fixed to the bottom, so the brand, which draws the header's backdrop there, and
// the navigation are named instead, and both stay above the gliding title.
export const motion = `@media (prefers-reduced-motion: no-preference) {
  a { transition: color 160ms ease-out, text-decoration-color 160ms ease-out; }
  .read { transition: background-color 160ms ease-out, color 160ms ease-out; }
  .pill { transition: background-color 160ms ease-out, color 160ms ease-out, box-shadow 160ms ease-out; }
  .page-scroll { transition: opacity 180ms ease-out; }
  .figure-scroll::before, .figure-scroll::after { transition: opacity 120ms ease-out; }
  a.figure-row { transition: color 160ms ease-out; }
  a.figure-row::before { transition: opacity 160ms ease-out; }

  .data-table td.lead::before { transition: background-color 160ms ease-out; }
  @supports (interpolate-size: allow-keywords) and selector(details::details-content) {
    .story { interpolate-size: allow-keywords; }
    .story::details-content { block-size: 0; overflow: clip; transition: block-size 220ms ease-out, content-visibility 220ms allow-discrete; }
    .story[open]::details-content { block-size: auto; }
  }
  .story[open] .read { animation: story-read-in 80ms ease-out 110ms backwards; }
  .story[open] .read:nth-child(2) { animation-delay: 150ms; }
  .story[open] .read:nth-child(3) { animation-delay: 190ms; }
  .story[open] .read:focus-visible { animation: none; }

  .row::before { transition: opacity 120ms ease-out; }
  .spark-end { transition: transform 120ms ease-out; }
  .row code { transition: background-color 120ms ease-out, box-shadow 120ms ease-out; }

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

  .status:has(:focus-visible) .status-card, .status-toggle[open] + .status-card { animation: card-rise 160ms ease-out backwards; }
  .status:has(:focus-visible) .status-toggle::after, .status-toggle[open]::after { animation: card-arrow-rise 160ms ease-out backwards; }
  .status.above:has(:focus-visible) .status-toggle::after, .status.above .status-toggle[open]::after { animation-name: card-arrow-above; }
  @media (hover: hover) {
    .status:hover .status-card { animation: card-rise 160ms ease-out backwards; }
    .status:hover .status-toggle::after { animation: card-arrow-rise 160ms ease-out backwards; }
    .status.above:hover .status-toggle::after { animation-name: card-arrow-above; }
    .status:hover:not(:focus-within) .status-toggle:not([open]) + .status-card, .status:hover:not(:focus-within) .status-toggle:not([open])::after { animation-delay: 150ms; }
  }
  .field :is(input, textarea) { transition: border-color 120ms ease-out, box-shadow 120ms ease-out; }
  .post-form .pill-primary { transition: transform 80ms ease-out, background-color 80ms ease-out; }
  .post-form .pill-primary:active { transform: scale(0.98); }
  .pill-copy { transition: transform 80ms ease-out, background-color 120ms ease-out; }
  .pill-copy:active { transform: scale(0.98); }

  .stream-body { transition: opacity 160ms ease-out; }
  :root.chrome-ready .filters { --dock-duration: 280ms; --dock-step: 35ms; transition: z-index 0s calc(var(--dock-duration) + 3 * var(--dock-step)); }
  :root.chrome-ready .filters:is(.merged, .moving) { transition-delay: 0s; }
  :root.chrome-ready .filters::before { transition: opacity 200ms ease-out; }
  :root.chrome-ready .filters .filter, :root.chrome-ready .filters li::after { transition: transform var(--dock-duration) cubic-bezier(0.2, 0, 0, 1) calc(var(--dock-order, 0) * var(--dock-step)); }
  :root.chrome-ready .filters.instant .filter, :root.chrome-ready .filters.instant li::after { transition: none; }
  .filters li:nth-last-child(2) { --dock-order: 1; }
  .filters li:nth-last-child(3) { --dock-order: 2; }
  .filters li:nth-last-child(n+4) { --dock-order: 3; }
  :root.revealed :is(.row, .hero-kicker) .signal i, :root.revealed :is(.spark-line, .spark-end) { animation: none; }
  :root.revealed .spark-wait .spark-line { stroke-dashoffset: 0; clip-path: none; }
  :root.revealed .spark-wait .spark-end { opacity: 1; }

  @view-transition { navigation: auto; }
  :root:active-view-transition:not(.vt-filter) .site-header { view-transition-name: site-header; }
  :root:active-view-transition:not(.vt-filter) main { view-transition-name: page-main; }
  :root:active-view-transition:not(.vt-filter) .hero { view-transition-name: hero; }
  :root:active-view-transition:not(.vt-filter) .board { view-transition-name: board; }
  :root:active-view-transition .stream-body { view-transition-name: stream-body; }
  :root:active-view-transition:not(.vt-filter) .filters.merged { view-transition-name: filter-bar; }
  :root:active-view-transition:not(.vt-filter) :is(.site-header, .brand)::before { background: var(--paper); }
  :root.vt-filter:not(.vt-filter-move) .filter[aria-current="page"] { view-transition-name: filter-current; }
  :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(1) .filter-label { view-transition-name: filter-label-1; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(2) .filter-label { view-transition-name: filter-label-2; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(3) .filter-label { view-transition-name: filter-label-3; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(4) .filter-label { view-transition-name: filter-label-4; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(5) .filter-label { view-transition-name: filter-label-5; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(6) .filter-label { view-transition-name: filter-label-6; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(7) .filter-label { view-transition-name: filter-label-7; } :root.vt-filter:not(.vt-filter-move) .filters li:nth-child(8) .filter-label { view-transition-name: filter-label-8; }
  :root.vt-filter-move .filters { view-transition-name: filter-bar; transition: none; }
  :root.vt-filter-move .filters::before { background: var(--paper); transition: none; }
  :root.vt-filter-move .filters .filter, :root.vt-filter-move .filters li::after { transition: none; }
  :root:active-view-transition .vt-entry-title { view-transition-name: entry-title; width: fit-content; max-width: 100%; }
  .vt-entry-title .row-link::after { display: none; }
  @media (max-width: 720px) {
    :root:active-view-transition:not(.vt-filter) .site-header { view-transition-name: none; }
    :root:active-view-transition:not(.vt-filter) .brand { view-transition-name: site-brand; }
    :root:active-view-transition:not(.vt-filter) .site-nav { view-transition-name: site-nav; background: var(--white); }
  }
  ::view-transition-group(*) { animation-duration: 180ms; animation-timing-function: ease-out; }
  ::view-transition-group(site-header), ::view-transition-group(site-brand), ::view-transition-group(site-nav) { z-index: 10; }
  ::view-transition-group(filter-bar) { z-index: 11; }
  ::view-transition-new(page-main), ::view-transition-new(hero):only-child, ::view-transition-new(board):only-child, ::view-transition-new(stream-body):only-child { animation-name: rise; }
  ::view-transition-group(stream-body) { animation-name: none; clip-path: inset(var(--vt-clip, -100vh -100vw)); }
  ::view-transition-old(stream-body), ::view-transition-new(stream-body) { width: 100%; height: auto; }
  ::view-transition-group(filter-current) { z-index: 1; border-radius: 999px; background: var(--ink); animation-duration: 420ms; animation-timing-function: linear(0, 0.2 6%, 0.55 13%, 0.86 21%, 1.03 30%, 1.07 37%, 1.05 45%, 1.01 58%, 0.995 72%, 1); }
  ::view-transition-old(filter-current), ::view-transition-new(filter-current) { animation: none; opacity: 0; }
  ::view-transition-group(filter-label-1), ::view-transition-group(filter-label-2), ::view-transition-group(filter-label-3), ::view-transition-group(filter-label-4), ::view-transition-group(filter-label-5), ::view-transition-group(filter-label-6), ::view-transition-group(filter-label-7), ::view-transition-group(filter-label-8) { z-index: 2; }
  ::view-transition-group(entry-title) { z-index: 3; overflow: clip; animation-duration: 280ms; animation-timing-function: cubic-bezier(0.2, 0, 0, 1); }
  ::view-transition-old(entry-title), ::view-transition-new(entry-title) { width: 100%; height: auto; transform-origin: left top; }
  ::view-transition-old(entry-title) { animation-duration: 120ms; }
  ::view-transition-new(entry-title) { animation-duration: 280ms; }
}
::view-transition-old(root), ::view-transition-new(root) { animation: none; }
@keyframes spark-draw { from { stroke-dashoffset: 1; } }
@keyframes spark-reveal { from { clip-path: inset(0 100% 0 0); } }
@keyframes spark-end { from { opacity: 0; transform: scale(0); } }
@keyframes rise { from { opacity: 0; transform: translateY(4px); } }
@keyframes bar-rise { from { transform: scaleY(0.2); } }
@keyframes card-rise { from { opacity: 0; transform: translateY(6px); visibility: hidden; } }
@keyframes card-arrow-rise { from { opacity: 0; transform: translate(-50%, 6px) rotate(45deg); visibility: hidden; } }
@keyframes card-arrow-above { from { opacity: 0; transform: translate(-50%, 6px) rotate(225deg); visibility: hidden; } }
@keyframes story-read-in { from { opacity: 0; } }
`;
