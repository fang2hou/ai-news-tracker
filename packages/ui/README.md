# @tracker/ui

Server-rendered layout and components for the reader site and for source pages.

## Prose with code

`prose(text)` sets model prose and verbatim source text on a page, and `proseText(text)` gives it as plain text for a `<title>`, an Open Graph tag or a description. The text is escaped as any interpolated string is, inside a code span and outside it; no markup is read except the span.

A code span is a run of backticks closed by a run of the same length, with at most 200 characters (counted as characters, not UTF-16 code units) between them, all on one line (a line break is `\n`, `\r`, U+2028 or U+2029): `` `claude auth login` `` and ``` ``a`b`` ```. One space of padding on both sides is dropped. A lone backtick, a run that never closes, an empty or blank span and a span longer than 200 characters stay as written; runs pair first and the pair is judged after, so a blank or over-long pair stays as written whole and its closing run opens nothing. `proseSlice` sets part of a text from the spans of the whole text. `codeRanges` gives each span's place in the text, for code that cuts prose (the timeline's first sentence never ends inside one). Backticks pair from the left, as in CommonMark. Stored model prose keeps only balanced single-backtick spans (`cleanModelText`), and the Discord and Slack outputs read the same spans.

The blocks, the entry page's headline and summary, the timeline's headlines and first sentences, and a score's reason, a source's reason rows on the entry page and a submission's headline use `prose`. Labels, attributions, quote sources, an entry's own title and everything the deployment writes stay plain.

## Shared static files

`public/` holds the files the pages refer to through `ASSETS` and `fontFaces`, at the paths they are served at:

| Path | Holds |
| --- | --- |
| `public/assets/app/` | The app icon, from the design's `app-icon.png`: 180 pixels square (the touch icon and the header's mark) and 64 (the favicon). |
| `public/assets/fonts/` | Outfit (variable, Latin and Latin Extended) and M PLUS 1p (the Japanese subsets, weights 400, 500, 700 and 800), as WOFF2 files split by unicode range, from [Fontsource](https://fontsource.org) 5.3.0 (`@fontsource-variable/outfit`, `@fontsource/m-plus-1p`), which builds them from [Google Fonts](https://github.com/google/fonts). Both are under the SIL Open Font License 1.1; each family's `OFL.txt` holds its license and copyright. Only a Japanese site names M PLUS 1p. |

Every deployment serves these files at the same paths, at the root of its origin. `UI_PUBLIC_DIR` from `@tracker/ui/public` is the directory as a `file:` URL, for a build step or a local run to copy or serve. Page code never imports that entry point. The response headers for these files are the deployment's, since they depend on how its platform serves static files.

`src/public.test.ts` checks that every file the stylesheet names in every locale is present, that each font family has its license beside it, and that nothing else is in `public/`.
