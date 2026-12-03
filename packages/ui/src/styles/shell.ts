// The header, the navigation, and from 720 px down the navigation as a bar fixed at the bottom.
// The header sticks to the top at one height over a frosted backdrop, a translucent paper over a
// blur, at all times; once the page scrolls, or always when the script does not run, the backdrop
// gains a hairline. The backdrop is drawn by a pseudo-element, never by the header itself: a
// filter, transform or containment on the header would make it the containing block of the
// navigation, which is fixed to the bottom on a narrow screen. On a narrow screen the brand draws
// it across the whole header instead: the brand is named in a view transition there, so the
// backdrop travels in its layer, above a title gliding into the page. A named element blurs
// nothing behind it, so during a page transition the backdrop is plain paper.
// The body is an inline-size container, so a row highlight sizes its overhang from the width
// the page really has, beside a classic scrollbar too; that containment fixes nothing in place.
export const shell = `:root { --header-h: 4.25rem; --sticky-top: var(--header-h); }
.skip-link {
  position: absolute;
  left: 1rem;
  top: -100%;
  z-index: 30;
  padding: 0.5rem 1rem;
  background: var(--white);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 0.5rem;
}
.skip-link:focus { top: 1rem; }

.site-header { position: sticky; top: 0; z-index: 25; }
.site-header::before { content: ""; position: absolute; inset: 0; z-index: -1; border-bottom: 1px solid transparent; background: rgb(247 245 240 / 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); pointer-events: none; }
:root:is(.scrolled, :not(.page-scroll-ready)) .site-header::before { border-bottom-color: var(--line); }
.site-header .wrap { display: flex; align-items: center; justify-content: space-between; gap: 2rem; height: var(--header-h); }
.brand { display: inline-flex; align-items: center; gap: 0.75rem; color: var(--ink); text-decoration: none; font-family: var(--font-latin); font-size: 1.25rem; font-weight: 600; line-height: 2rem; }
.brand:hover { color: var(--ink); }
.brand-mark { display: block; width: 2.25rem; height: 2.25rem; flex: none; border-radius: 0.5625rem; background: var(--ink); }
.site-nav ul { display: flex; margin: 0 -0.75rem 0 0; padding: 0; list-style: none; }
.site-nav a { position: relative; display: block; padding: 0.5rem 0.75rem; color: var(--muted); font-size: 0.9375rem; line-height: 1.5rem; text-align: center; text-decoration: none; }
.site-nav a:hover { color: var(--ink); }
.site-nav a[aria-current="page"] { color: var(--ink); font-weight: 700; }
.site-nav a[aria-current="page"]::after { content: ""; position: absolute; left: calc(50% - 1rem); bottom: -0.0625rem; width: 2rem; height: 3px; border-radius: 2px; background: var(--gold-6); }

.page-scroll { position: fixed; z-index: 40; top: 0; right: 0.5rem; width: 4px; height: 0; border-radius: 2px; background: var(--muted); opacity: 0; pointer-events: none; }
.page-scroll.shown { opacity: 0.72; }

#main, :target { scroll-margin-top: calc(var(--sticky-top) + 1rem); }
main { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; width: min(var(--content), 100% - 2 * var(--gutter)); margin-inline: auto; padding-bottom: 6rem; }
body { overflow-x: clip; container-type: inline-size; }

@media (max-width: 720px) {
  :root { --header-h: 3.25rem; }
  .site-header::before { content: none; }
  .brand::before { content: ""; position: absolute; inset: 0; z-index: -1; border-bottom: 1px solid transparent; background: rgb(247 245 240 / 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); pointer-events: none; }
  :root:is(.scrolled, :not(.page-scroll-ready)) .brand::before { border-bottom-color: var(--line); }
  .site-nav { position: fixed; z-index: 20; left: 0; right: 0; bottom: 0; background: rgb(255 255 255 / 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); padding-bottom: env(safe-area-inset-bottom); }
  .site-nav ul { justify-content: space-around; margin: 0; }
  .site-nav li { flex: 1; }
  .site-nav a { padding: 1.875rem 0 1.75rem; color: var(--soft); font-size: 0.8125rem; line-height: 1.375rem; }
  .site-nav a[aria-current="page"]::after { top: 0.75rem; bottom: auto; }
  main { padding-bottom: calc(8rem + env(safe-area-inset-bottom)); }
}
`;
