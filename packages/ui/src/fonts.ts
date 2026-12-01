import type { LocaleId } from "@tracker/engine";

import { ASSETS } from "./assets.ts";
import { M_PLUS_1P_SUBSETS } from "./font-subsets.ts";

// Outfit is variable, so one file per subset holds every weight.
const OUTFIT: readonly (readonly [string, string])[] = [
  [
    "outfit-latin-ext-wght-normal.woff2",
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
  ],
  [
    "outfit-latin-wght-normal.woff2",
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  ],
];

export const M_PLUS_1P_WEIGHTS = [400, 500, 700, 800] as const;

function face(family: string, weight: string, file: string, range: string): string {
  return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(${file}) format("woff2");unicode-range:${range}}`;
}

/** Every font file `fontFaces` can refer to, as paths under `ASSETS.fonts`. */
export function fontFiles(locale: LocaleId): string[] {
  const outfit = OUTFIT.map(([file]) => `outfit/${file}`);
  if (locale !== "ja") return outfit;
  return [
    ...outfit,
    ...M_PLUS_1P_WEIGHTS.flatMap((weight) =>
      M_PLUS_1P_SUBSETS.map(([index]) => `m-plus-1p/m-plus-1p-${index}-${weight}-normal.woff2`),
    ),
  ];
}

/**
 * The `@font-face` rules for a locale: Outfit for Latin everywhere, and M PLUS 1p for Japanese
 * pages only, split by unicode range so a page downloads only the files its text needs. Simplified
 * Chinese uses the system's CJK fonts.
 */
export function fontFaces(locale: LocaleId): string {
  const root = ASSETS.fonts;
  const rules = OUTFIT.map(([file, range]) =>
    face("Outfit", "100 900", `${root}/outfit/${file}`, range),
  );
  if (locale === "ja") {
    for (const weight of M_PLUS_1P_WEIGHTS) {
      for (const [index, range] of M_PLUS_1P_SUBSETS) {
        rules.push(
          face(
            "M PLUS 1p",
            String(weight),
            `${root}/m-plus-1p/m-plus-1p-${index}-${weight}-normal.woff2`,
            range,
          ),
        );
      }
    }
  }
  return `${rules.join("\n")}\n`;
}
