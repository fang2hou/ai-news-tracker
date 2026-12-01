import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { ASSETS, fontFaces, fontFiles } from "@tracker/ui";

import { ICONS } from "./composition.ts";
import { PUBLIC_DIR, matches, parseHeaders, staticAssets } from "./static.ts";

const exists = (path: string): boolean => existsSync(new URL(`.${path}`, PUBLIC_DIR));

const files = globSync("**/*", { cwd: fileURLToPath(PUBLIC_DIR) })
  .filter((name) => !name.split("/").some((part) => /^[._]/u.test(part)))
  .filter((name) => /\.[a-z0-9]+$/u.test(name))
  .map((name) => `/${name}`);

const rules = parseHeaders(readFileSync(new URL("_headers", PUBLIC_DIR), "utf8"));

test("every icon the composition names is a file in the deployment's assets", () => {
  for (const path of Object.values(ICONS)) assert.ok(exists(path), path);
});

test("the app icons and every font file the stylesheet names, in every locale, are assets", () => {
  for (const path of [ASSETS.appIcon, ASSETS.touchIcon, ASSETS.favicon]) {
    assert.ok(exists(path), path);
  }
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
    const license = readFileSync(new URL(`assets/fonts/${family}/OFL.txt`, PUBLIC_DIR), "utf8");
    assert.match(license, /SIL Open Font License, Version 1\.1/u);
  }
  for (const font of files.filter((name) => name.endsWith(".woff2"))) {
    assert.ok(fontFiles("ja").includes(font.slice(`${ASSETS.fonts}/`.length)), font);
  }
});

test("every asset gets its headers from exactly one _headers rule, with the security headers", () => {
  assert.ok(files.length > 0);
  for (const file of files) {
    const matching = rules.filter((rule) => matches(rule.pattern, file));
    assert.equal(matching.length, 1, file);
    const headers = new Map(matching[0]?.headers);
    assert.match(headers.get("content-security-policy") ?? "", /^default-src 'none';/u);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.ok(headers.has("cache-control"), file);
  }
});

test("the local run serves a file with its headers and leaves every other path to the site", async () => {
  const serve = staticAssets();
  const icon = serve(ICONS.hackerNews);
  assert.ok(icon !== null);
  assert.equal(icon.headers.get("content-type"), "image/svg+xml");
  assert.equal(icon.headers.get("x-content-type-options"), "nosniff");
  assert.match(await icon.text(), /<svg/u);
  const font = serve(`${ASSETS.fonts}/${fontFiles("ja").at(-1) ?? ""}`);
  assert.equal(font?.headers.get("content-type"), "font/woff2");
  assert.equal(font?.headers.get("cache-control"), "public, max-age=31536000, immutable");
  for (const path of [
    "/",
    "/_headers",
    "/assets/icons/missing.png",
    "/assets/icons",
    "/assets/site.0123456789abcdef.css",
    "/assets/../src/static.ts",
    "/assets/%2e%2e/%2e%2e/package.json",
    "/assets/icons/..%2f..%2f_headers",
    "/assets//icons/pi.png",
    "/assets/icons/%E0%A4%A",
  ]) {
    assert.equal(serve(path), null, path);
  }
});
