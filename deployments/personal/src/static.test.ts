import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

import { ASSETS, fontFiles } from "@tracker/ui";
import { UI_PUBLIC_DIR } from "@tracker/ui/public";

import { ICONS } from "./composition.ts";
import {
  PUBLIC_DIR,
  assembleAssets,
  assetFiles,
  matches,
  parseHeaders,
  staticAssets,
} from "./static.ts";

const exists = (path: string): boolean => existsSync(new URL(`.${path}`, PUBLIC_DIR));

// Every served file: configuration files such as `_headers` are not served.
const files = [...assetFiles().keys()]
  .filter((name) => !name.split("/").some((part) => /^[._]/u.test(part)))
  .map((name) => `/${name}`);

const rules = parseHeaders(readFileSync(new URL("_headers", PUBLIC_DIR), "utf8"));

test("every icon the composition names is a file in the deployment's assets", () => {
  for (const path of Object.values(ICONS)) {
    assert.ok(exists(path), path);
    // Outputs send these icons to chat clients, which show no SVG.
    assert.doesNotMatch(path, /\.svg$/u, path);
  }
});

test("Orca keeps its existing icon path and approved artwork", () => {
  assert.equal(ICONS.orca, "/assets/icons/orca-crop.png");
  const artwork = readFileSync(new URL(`.${ICONS.orca}`, PUBLIC_DIR));
  assert.equal(
    createHash("sha256").update(artwork).digest("hex"),
    "b79dd6b4bd8d311ac64cabee9f7bdd36be7d6a4c1c294cdefce36575079fe6e1",
  );
  assert.notDeepStrictEqual(artwork, readFileSync(new URL(`.${ICONS.rex}`, PUBLIC_DIR)));
});

test("the shared app icons and fonts come from @tracker/ui, and no root shadows another", () => {
  const all = assetFiles();
  for (const path of [ASSETS.touchIcon, ASSETS.favicon]) {
    assert.equal(all.get(path.slice(1))?.href, new URL(`.${path}`, UI_PUBLIC_DIR).href, path);
  }
  for (const file of fontFiles("ja")) {
    const path = `${ASSETS.fonts}/${file}`.slice(1);
    assert.ok(all.get(path)?.href.startsWith(UI_PUBLIC_DIR.href), path);
  }
  assert.ok(all.has("_headers"));
  assert.ok(all.has("assets/fonts/outfit/OFL.txt"));
  assert.throws(() => assetFiles([PUBLIC_DIR, PUBLIC_DIR]), /_headers is in both/u);
});

test("the build step copies every root into one directory and replaces what was there", () => {
  const out = pathToFileURL(`${mkdtempSync(join(tmpdir(), "assets-"))}/public/`);
  mkdirSync(new URL("stale/", out), { recursive: true });
  writeFileSync(new URL("stale/old.txt", out), "old");
  const count = assembleAssets(out);
  const copied = readdirSync(fileURLToPath(out), { recursive: true, withFileTypes: true })
    .filter((found) => found.isFile())
    .map((found) => relative(fileURLToPath(out), join(found.parentPath, found.name)))
    .map((path) => path.split(sep).join("/"))
    .toSorted();
  assert.deepStrictEqual(copied, [...assetFiles().keys()].toSorted());
  assert.equal(count, copied.length);
  const icon = ICONS.hackerNews.slice(1);
  assert.deepStrictEqual(readFileSync(new URL(icon, out)), readFileSync(new URL(icon, PUBLIC_DIR)));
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
  assert.equal(icon.headers.get("content-type"), "image/png");
  assert.equal(icon.headers.get("x-content-type-options"), "nosniff");
  // Chat clients show only raster images, and outputs link these icons.
  const bytes = new Uint8Array(await icon.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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
