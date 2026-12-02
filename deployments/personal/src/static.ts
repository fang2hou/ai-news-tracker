import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { UI_PUBLIC_DIR } from "@tracker/ui/public";

// This deployment's own static files: the source icons and `_headers`. A file at
// `public/<path>` is served at `/<path>`.
export const PUBLIC_DIR = new URL("../public/", import.meta.url);

// Every directory the Worker's static assets come from, in the order a path is looked up: this
// deployment's own files, then the app icon and the fonts every deployment shares from
// `@tracker/ui`. No path may be in two of them.
export const ASSET_ROOTS: readonly URL[] = [PUBLIC_DIR, UI_PUBLIC_DIR];

// Where the build step puts them together, because Wrangler serves one directory
// (`assets.directory` in `wrangler.jsonc`). Generated, and not in the repository.
export const ASSETS_OUT = new URL("../out/public/", import.meta.url);

const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

export interface HeaderRule {
  readonly pattern: string;
  readonly headers: readonly (readonly [string, string])[];
}

/** The rules of a `_headers` file: a URL pattern, then its headers indented under it. */
export function parseHeaders(text: string): HeaderRule[] {
  const rules: { pattern: string; headers: [string, string][] }[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/u.test(line)) {
      rules.push({ pattern: line.trim(), headers: [] });
      continue;
    }
    const at = line.indexOf(":");
    const rule = rules.at(-1);
    if (rule === undefined || at === -1) throw new Error(`Unreadable _headers line: ${line}`);
    rule.headers.push([line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()]);
  }
  return rules;
}

// A pattern's `*` matches any run of characters, slashes included.
export function matches(pattern: string, pathname: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, "u").test(pathname);
}

/**
 * Every file under the roots, by its path relative to its root with `/` separators: the assets
 * and `_headers`, but no dotfile, which is local clutter such as `.DS_Store`. A path found under
 * two roots is an error, so no root can shadow another.
 */
export function assetFiles(roots: readonly URL[] = ASSET_ROOTS): Map<string, URL> {
  const files = new Map<string, URL>();
  for (const root of roots) {
    const rootPath = fileURLToPath(root);
    for (const found of readdirSync(rootPath, { recursive: true, withFileTypes: true })) {
      if (!found.isFile() || found.name.startsWith(".")) continue;
      const file = join(found.parentPath, found.name);
      const path = relative(rootPath, file).split(sep).join("/");
      const known = files.get(path);
      if (known !== undefined) {
        throw new Error(`${path} is in both ${fileURLToPath(known)} and ${file}`);
      }
      files.set(path, pathToFileURL(file));
    }
  }
  return files;
}

/** Replaces `out` with a copy of every file under the roots, and returns how many there are. */
export function assembleAssets(out: URL, roots: readonly URL[] = ASSET_ROOTS): number {
  const files = assetFiles(roots);
  const outPath = fileURLToPath(out);
  rmSync(outPath, { recursive: true, force: true });
  for (const [path, source] of files) {
    const target = join(outPath, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(fileURLToPath(source), target);
  }
  return files.size;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Serves the roots as the Worker's static assets would: a request whose path names a file gets
 * it, with the headers of every `_headers` rule that matches; anything else is left to the site.
 * Files whose name starts with `_` or `.` are configuration, not assets. The rules are this
 * deployment's own `_headers`.
 */
export function staticAssets(
  roots: readonly URL[] = ASSET_ROOTS,
): (pathname: string) => Response | null {
  const rootPaths = roots.map((root) => fileURLToPath(root));
  const headersFile = roots.map((root) => new URL("_headers", root)).find((url) => existsSync(url));
  if (headersFile === undefined) throw new Error("No root holds a _headers file");
  const rules = parseHeaders(readFileSync(headersFile, "utf8"));
  return (pathname) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    const segments = decoded.split("/").slice(1);
    if (segments.some((part) => part === "" || /^[._]/u.test(part) || /[\\\0]/u.test(part))) {
      return null;
    }
    const file = rootPaths.map((rootPath) => rootPath + segments.join(sep)).find(isFile);
    if (file === undefined) return null;
    const headers = new Headers({
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    for (const rule of rules) {
      if (!matches(rule.pattern, decoded)) continue;
      for (const [name, value] of rule.headers) headers.set(name, value);
    }
    return new Response(readFileSync(file), { headers });
  };
}
