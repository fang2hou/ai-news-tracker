# Site design file

`design/site.figcraft` is the canonical visual design source for the AI News Tracker reader site. Changes to page layouts or shared UI components start with a preview here before code is written (see [AGENTS.md](../AGENTS.md#boundaries) and [CONTRIBUTING.md](../CONTRIBUTING.md#ui-design-previews)).

## Pages

| Page | Holds |
| --- | --- |
| `01 Foundations` | Native FigCraft variable collections (`palette`, `semantic`, `layout`), 17 native text styles, and a visual reference of colours, typography scale, spacing, radii/squircles, gold surfaces, signal/tier marks, origin tiles, and badges. |
| `02 Components` | Reusable FigCraft components shared across pages: site header and mobile bottom navigation (see [Navigation](#navigation)), gold title banner and entry edge label, home hero, tracked-tools board (including the "no summary yet" fallback note row), read buttons, pills, filter bar, timeline rows, entry point items with the insight line, why card, discussion stance card, trend table rows, form fields, empty state, status cards, and digest reference chips. |
| `03 Screens — Desktop (1440px)` | Full-width `1440px` (`--content: 75rem` / `1200px` centred) screens in `zh-CN` with production content: Timeline (`/`), Entry (`/e/<id>`), Trend (`/s/hn/trend`), Submissions (`/s/submissions/`), Status (`/status`), Daily archive (`/d/daily`), and Daily issue (`/d/daily/<day>`). Daily pages open with the shared gold `edgeTitle` banner (see [Gold title banner](#gold-title-banner)). |
| `04 Screens — Mobile (390px)` | Matching `390px` screens with the `52px` brand header and fixed frosted bottom navigation bar for all seven pages above. |
| `05 Proposal — Weekly Report` | **Proposal (not yet implemented):** `Proposal-Weekly-Archive-{Desktop-1440,Mobile-390}` (`/d/weekly`) and `Proposal-Weekly-Issue-{Desktop-1440,Mobile-390}` (`/d/weekly/<period>`). The weekly pages reuse the daily pages as built: the archive has the daily archive's rows (date, headline, section headings), with the row date in a compact form without weekdays (`12月7日 至 12月13日`, the `{start} 至 {end}` range of `site.digest.range`) so it fits the `11rem` date column on one line, since a week always runs Monday to Sunday; this row format is part of the proposal and the site code for it is not written yet. The issue is one page like the daily issue (headline, lede, sections with their source chips, `往期周报`), with no contents, jump links or reading time. `日报` and `周报` are separate peer navigation entries (`时间线｜日报｜周报｜热榜｜投稿`, five tabs in the mobile bottom bar). Each frame carries a top `PROPOSAL · NOT IMPLEMENTED` strip outside the page viewport so standalone PNG exports stay labelled. |

## Navigation

- Every screen's header is an instance of `SiteHeader/Desktop` or `SiteHeader/Mobile`, and every mobile screen's bottom bar is an instance of `BottomNav/Mobile`; change the components on `02 Components` and every frame follows.
- `SiteHeader/Desktop` mirrors `.site-nav` in `packages/ui/src/styles/shell.ts`: each label sits on one line in a `40px` item (`8px 12px` padding, `15/24`), centred in the `68px` header and level with the site name. The current page is shown only by an override on its instance: bold `--ink` label and the item's `current-bar` (`32×3`, `--gold-6`) made visible. The bar is absolutely positioned (`38px` from the item's top, as `bottom: -1px`), so it never moves its label.
- `BottomNav/Mobile` draws its current-page marker above the label, absolutely positioned `12px` from the bar's top, as production does; labels sit `30px` from the top in every tab.
- Both navigation components carry a hidden `周报` item for the weekly proposal frames, which make it visible as a peer entry. Production frames keep it hidden.

## Gold title banner

- Every `edge-title` matches `.edge-title` in `packages/ui/src/styles/tables.ts`: title (`30/42` desktop, `24/34` mobile, `28px` icon) directly above one `14/24` line, hugging its text with a `64px` (desktop) or `32px` (mobile) rounded tail.
- The line under the title is never a description of the page. Archive pages state only the closing time (`每天 07:30 截稿`, `每周一 07:30 截稿`); issue pages state only the date (`12月17日 周四`) or, for a weekly issue, the week (`12月7日 周一 至 12月13日 周日`). Weekly archive rows use the compact week without weekdays (`12月7日 至 12月13日`).

## Prerequisites

For exports to match the live site's typography and line wrapping, install these fonts on the machine running FigCraft or `figcraft-cli`:

- **Outfit** (variable font, matching `packages/ui/public/assets/fonts/outfit/`) for Latin text and numerals.
- **PingFang SC** (built into macOS) for Simplified Chinese glyph fallback.
- **Menlo** (built into macOS) for monospace code blocks and tool names.

Running `figcraft-cli` with `--no-system-fonts` substitutes FigCraft's built-in fonts and shifts CJK glyph metrics.

## Opening, editing and exporting

- **Edit interactively**: open `design/site.figcraft` in the FigCraft desktop app (or via the `figcraft-live` MCP server with `ensure {path: "design/site.figcraft"}`), edit frames, and save back to `design/site.figcraft` (`file.save`).
- **Edit headlessly**: apply an atomic command script with `figcraft-cli run script.json --in design/site.figcraft --out design/site.figcraft --in-place` (`--in-place` lets `--out` replace the `--in` file; without it the command exits 2).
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
- **Daily archive rows**: on `Daily-Archive-Mobile-390` the row date is `13/20` with a `28px` gap to the headline, where production uses a `24px` line and `34px`, so each row is about `5px` shorter; on `Daily-Archive-Desktop-1440` the date sits `1px` higher than production.
- **Daily issue on mobile**: `Daily-Issue-Mobile-390` spaces paragraphs and chips `12px` apart and puts `往期日报` `44px` below the last section, where production uses `14px` and `56px`; `Proposal-Weekly-Issue-Mobile-390` uses production's values.
- **Header hairline**: production draws the header's bottom hairline only once the page scrolls; the frames show the resting state without it.
- **Interactive and dynamic states**: hover/focus states, View Transitions, `<details>` expand/collapse, and scroll fade masks are represented as static resting states (with key expanded/error states shown on `02 Components`).
