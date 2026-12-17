# Site design file

`design/site.figcraft` is the canonical visual design source for the AI News Tracker reader site. Changes to page layouts or shared UI components start with a preview here before code is written (see [AGENTS.md](../AGENTS.md#boundaries) and [CONTRIBUTING.md](../CONTRIBUTING.md#ui-design-previews)).

## Pages

| Page | Holds |
| --- | --- |
| `01 Foundations` | Native FigCraft variable collections (`palette`, `semantic`, `layout`), 17 native text styles, and a visual reference of colours, typography scale, spacing, radii/squircles, gold surfaces, signal/tier marks, origin tiles, and badges. |
| `02 Components` | Reusable FigCraft components shared across pages: site header and mobile bottom navigation, gold title banner and entry edge label, home hero, tracked-tools board (including the "no summary yet" fallback note row), read buttons, pills, filter bar, timeline rows, entry point items with the insight line, why card, discussion stance card, trend table rows, form fields, empty state, status cards, and digest reference chips. |
| `03 Screens — Desktop (1440px)` | Full-width `1440px` (`--content: 75rem` / `1200px` centred) screens in `zh-CN` with production content: Timeline (`/`), Entry (`/e/<id>`), Trend (`/s/hn/trend`), Submissions (`/s/submissions/`), Status (`/status`), Daily archive (`/d/daily`), and Daily issue (`/d/daily/<day>`). Daily pages use the shared gold `edgeTitle` banner. |
| `04 Screens — Mobile (390px)` | Matching `390px` screens with the `52px` brand header and fixed frosted bottom navigation bar for all seven pages above. |
| `05 Proposal — Weekly Report` | **Proposal (not yet implemented):** desktop and mobile screens for the weekly archive (`/d/weekly`) and weekly issue (`/d/weekly/<period>`), built on the shared gold `edgeTitle` banner, with Variant A (recommended: peer nav + right sticky TOC rail) and Variant B (alternative: consolidated `简报` nav + single-column inline section pills). Each frame carries a top proposal strip outside the page viewport so standalone PNG exports stay labelled. |

## Prerequisites

For exports to match the live site's typography and line wrapping, install these fonts on the machine running FigCraft or `figcraft-cli`:

- **Outfit** (variable font, matching `packages/ui/public/assets/fonts/outfit/`) for Latin text and numerals.
- **PingFang SC** (built into macOS) for Simplified Chinese glyph fallback.
- **Menlo** (built into macOS) for monospace code blocks and tool names.

Running `figcraft-cli` with `--no-system-fonts` substitutes FigCraft's built-in fonts and shifts CJK glyph metrics.

## Opening, editing and exporting

- **Edit interactively**: open `design/site.figcraft` in the FigCraft desktop app (or via the `figcraft-live` MCP server with `ensure {path: "design/site.figcraft"}`), edit frames, and save back to `design/site.figcraft` (`file.save`).
- **Edit headlessly**: apply an atomic command script with `figcraft-cli run script.json --in design/site.figcraft --out design/site.figcraft`.
- **Inspect and export PNGs without opening a window**:

```sh
# Inspect pages, frame bounds, styles, variables and embedded images
figcraft-cli info design/site.figcraft

# Export every top-level frame on a page at 2x scale (always outside the repository)
figcraft-cli export design/site.figcraft -o /tmp/site-exports/desktop/ --page "03 Screens — Desktop (1440px)" --scale 2
figcraft-cli export design/site.figcraft -o /tmp/site-exports/mobile/ --page "04 Screens — Mobile (390px)" --scale 2

# Export one frame by name
figcraft-cli export design/site.figcraft -o /tmp/timeline.png --page "03 Screens — Desktop (1440px)" --node "Timeline-Desktop-1440" --scale 2
```

**Never commit exported PNGs to the repository.** Export to `/tmp` (or another path outside the repository) for review and owner approval, and list the changed frame names in the pull request description so reviewers can re-export them locally.

## Traceability to code

- **Stylesheets**: `packages/ui/src/styles/base.ts` (`palette`, `semantic`, `layout`), `shell.ts`, `components.ts`, `timeline.ts`, `entry.ts`, `issue.ts`, `tables.ts`, `submit.ts`, and `pages.ts`.
- **Token naming**: every variable in `palette`, `semantic`, and `layout` matches its CSS custom property in `packages/ui/src/styles/base.ts` or `shell.ts`, with three exceptions lifted from hardcoded colours in `tables.ts` and `submit.ts` that are not CSS custom properties: `alert-bg` (`#fbeee9`), `alert-ink` (`#8a2f17`), and `alert-border` (`#b4532a`).
- **Icons**: app icon from `packages/ui/public/assets/app/icon-180.png`, source icons from `deployments/personal/public/assets/icons/`, and Lucide vector paths from `packages/ui/src/icons.ts`.

## Known differences from live browser rendering

- **Inline `<code>` chips**: backtick spans inside flowing paragraphs render without inline background pill boxes because FigCraft text-range styles apply font/weight/colour rather than inline box padding and fills.
- **Squircle curves**: CSS `@supports (corner-shape: squircle)` is approximated with FigCraft `cornerSmoothing: 0.6`.
- **Frosted backdrops**: CSS `backdrop-filter: blur(12px)` over scrolled content is represented by a resting translucent fill (`#FFFFFFEB`) on the mobile bottom navigation bar.
- **Sparkline threshold split**: CSS splits one polyline across two clipped SVG viewports at `y(threshold)`; FigCraft draws one vector stroke per sparkline over the dashed threshold line.
- **Interactive and dynamic states**: hover/focus states, View Transitions, `<details>` expand/collapse, and scroll fade masks are represented as static resting states (with key expanded/error states shown on `02 Components`).
