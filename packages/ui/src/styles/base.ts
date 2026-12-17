// The design's palette, type and spacing. Sizes are the design's pixels in rem (16 px each).
export const base = `:root {
  --paper: #f7f5f0;
  --white: #ffffff;
  --ink: #444139;
  --ink-pressed: #33312b;
  --muted: #6a6455;
  --soft: #949188;
  --line: #d4d1c9;
  --wash: #ebe8e1;
  --board-rule: #5a564c;
  --board-hover: #36342e;
  --gold-1: #fff9eb;
  --gold-2: #ffecbd;
  --gold-3: #f6da97;
  --gold-4: #e0c47d;
  --gold-5: #c2a765;
  --gold-6: #aa8c40;
  --gold-wash: #f2e9d3;
  --reading-warm: #585449;
  --reading-light: #fffdf6;
  --reading-gold: #e8d8ad;
  --reading-grey: #dedbd2;
  --deep: #685218;
  --bg: var(--paper);
  --surface: var(--white);
  --gold: var(--gold-6);
  --gold-ink: var(--deep);
  --highlight: var(--gold-1);
  --highlight-line: var(--gold-3);
  --radius: 1.5rem;
  --row-radius: 0.875rem;
  --row-overhang: clamp(calc(var(--gutter) - 0.75rem), calc((100cqi - var(--content)) / 2 - 0.75rem), 1rem);
  --content: 75rem;
  --gutter: 1.25rem;
  --inset: max(var(--gutter), calc((100% - var(--content)) / 2));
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
html { background: var(--paper); -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
:root.page-scroll-ready { scrollbar-width: none; }
:root.page-scroll-ready::-webkit-scrollbar { display: none; }
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--font);
  font-size: 1rem;
  line-height: 1.6;
  overflow-wrap: anywhere;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3 { margin: 0; line-height: 1.4; font-weight: 700; }
p { margin: 0; }
a { color: var(--deep); text-underline-offset: 0.2em; }
a:hover { color: var(--ink); }
:focus-visible { outline: 3px solid var(--gold-6); outline-offset: 3px; border-radius: 4px; }
main:focus { outline: none; }
.latin { font-family: var(--font-latin); }
.wrap { width: min(var(--content), 100% - 2 * var(--gutter)); margin-inline: auto; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;
