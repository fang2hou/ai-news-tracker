# Site design file

`design/site.figcraft` is the canonical visual design source for the AI News Tracker reader site. Every change to a page's layout or to a shared UI component starts with a preview here before code is written (see [AGENTS.md](../AGENTS.md#boundaries)).

## Pages

| Page | Holds |
| --- | --- |
| `01 Foundations` | Native FigCraft variable collections (`palette`, `semantic`, `layout`), 17 native text styles, and a visual reference of colours, typography scale, spacing, radii/squircles, gold surfaces, signal/tier marks, origin tiles, and badges. Every token name matches its CSS custom property or selector in `packages/ui/src/styles/`. |
| `02 Components` | Reusable FigCraft components shared across pages: site header and mobile bottom navigation, gold title banner and entry edge label, home hero, tracked-tools board (including the "no summary yet" fallback note row), read buttons, pills, filter bar, timeline rows, entry point items with the insight line, why card, discussion stance card, trend table rows, form fields, empty state, status cards, and digest reference chips. |
| `03 Screens — Desktop (1440px)` | Full-width `1440px` (`--content: 75rem` / `1200px` centred) screens in `zh-CN` with production content: Timeline (`/`), Entry (`/e/<id>`), Trend (`/s/hn/trend`), Submissions (`/s/submissions/`), Status (`/status`), Daily archive (`/d/daily`), and Daily issue (`/d/daily/<day>`). Daily pages reflect the shared gold `edgeTitle` banner from PR #136. |
| `04 Screens — Mobile (390px)` | Matching `390px` screens with the `52px` brand header and fixed frosted bottom navigation bar for all seven pages above. |
| `05 Proposal — Weekly Report` | **Proposal (not yet implemented):** desktop and mobile screens for the weekly archive (`/d/weekly`) and weekly issue (`/d/weekly/<period>`), built on the shared gold `edgeTitle` banner, with Variant A (recommended: peer nav + right sticky TOC rail) and Variant B (alternative: consolidated `简报` nav + single-column inline section pills). |

## Opening and exporting

Open the file in the FigCraft desktop app (or via the `figcraft-live` MCP server with `ensure {path: "design/site.figcraft"}`).

For headless inspection and PNG exports without opening a window, use `figcraft-cli`:

```sh
# Inspect pages, frame bounds, styles, variables and embedded images
figcraft-cli info design/site.figcraft

# Export every top-level frame on a page at 2x scale
figcraft-cli export design/site.figcraft -o /tmp/site-exports/desktop/ --page "03 Screens — Desktop (1440px)" --scale 2
figcraft-cli export design/site.figcraft -o /tmp/site-exports/mobile/ --page "04 Screens — Mobile (390px)" --scale 2

# Export one frame by name
figcraft-cli export design/site.figcraft -o /tmp/timeline.png --page "03 Screens — Desktop (1440px)" --node "Timeline-Desktop-1440" --scale 2
```

## Traceability and fonts

- **Stylesheets**: `packages/ui/src/styles/base.ts` (`palette`, `semantic`, `layout`), `shell.ts`, `components.ts`, `timeline.ts`, `entry.ts`, `issue.ts`, `tables.ts`, `submit.ts`, and `pages.ts`.
- **Icons**: App icon from `packages/ui/public/assets/app/icon-180.png`, source icons from `deployments/personal/public/assets/icons/`, and Lucide vector paths from `packages/ui/src/icons.ts`.
- **Fonts**: Text layers use `Outfit` (Latin and digits, matching `--font-latin`) with macOS system fallback to `PingFang SC` for Simplified Chinese, plus `Menlo` for monospace snippets. Running `figcraft-cli` with `--no-system-fonts` substitutes built-in fonts and changes CJK glyph metrics.
