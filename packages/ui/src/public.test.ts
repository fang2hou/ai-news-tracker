import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ASSETS } from "./assets.ts";
import { fontFaces, fontFiles } from "./fonts.ts";
import { UI_PUBLIC_DIR } from "./public.ts";

const exists = (path: string): boolean => existsSync(new URL(`.${path}`, UI_PUBLIC_DIR));

test("the app icons and every font file the stylesheet names, in every locale, are in public/", () => {
  for (const path of [ASSETS.touchIcon, ASSETS.favicon]) assert.ok(exists(path), path);
  for (const locale of ["ja", "zh-CN", "en"] as const) {
    const urls = [...fontFaces(locale).matchAll(/url\(([^)]+)\)/gu)].map((match) => match[1]);
    assert.ok(urls.length > 0);
    for (const url of urls) assert.ok(url !== undefined && exists(url), url);
    for (const file of fontFiles(locale)) assert.ok(exists(`${ASSETS.fonts}/${file}`), file);
  }
});

test("only Japanese pages name M PLUS 1p, and each font file has its license beside it", () => {
  assert.ok(fontFaces("ja").includes('"M PLUS 1p"'));
  assert.ok(!fontFaces("zh-CN").includes("M PLUS 1p"));
  assert.ok(!fontFaces("en").includes("M PLUS 1p"));
  for (const family of ["outfit", "m-plus-1p"]) {
    const license = readFileSync(new URL(`assets/fonts/${family}/OFL.txt`, UI_PUBLIC_DIR), "utf8");
    assert.match(license, /SIL Open Font License, Version 1\.1/u);
  }
  const fonts = globSync("assets/fonts/**/*.woff2", { cwd: fileURLToPath(UI_PUBLIC_DIR) });
  assert.ok(fonts.length > 0);
  for (const font of fonts) {
    assert.ok(fontFiles("ja").includes(font.slice("assets/fonts/".length)), font);
  }
});

test("public/ holds only what ASSETS names: the app icons and the fonts", () => {
  const top = globSync("*/*", { cwd: fileURLToPath(UI_PUBLIC_DIR) }).toSorted();
  assert.deepStrictEqual(top, ["assets/app", "assets/fonts"]);
});
