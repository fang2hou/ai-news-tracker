# @tracker/ui

Server-rendered layout and components for the reader site and for source pages.

## Shared static files

`public/` holds the files the pages refer to through `ASSETS` and `fontFaces`, at the paths they are served at:

| Path | Holds |
| --- | --- |
| `public/assets/app/` | The app icon, from the design's `app-icon.png`: 180 pixels square (the touch icon and the header's mark) and 64 (the favicon). |
| `public/assets/fonts/` | Outfit (variable, Latin and Latin Extended) and M PLUS 1p (the Japanese subsets, weights 400, 500, 700 and 800), as WOFF2 files split by unicode range, from [Fontsource](https://fontsource.org) 5.3.0 (`@fontsource-variable/outfit`, `@fontsource/m-plus-1p`), which builds them from [Google Fonts](https://github.com/google/fonts). Both are under the SIL Open Font License 1.1; each family's `OFL.txt` holds its license and copyright. Only a Japanese site names M PLUS 1p. |

Every deployment serves these files at the same paths, at the root of its origin. `UI_PUBLIC_DIR` from `@tracker/ui/public` is the directory as a `file:` URL, for a build step or a local run to copy or serve. Page code never imports that entry point. The response headers for these files are the deployment's, since they depend on how its platform serves static files.

`src/public.test.ts` checks that every file the stylesheet names in every locale is present, that each font family has its license beside it, and that nothing else is in `public/`.
