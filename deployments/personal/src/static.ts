import { readFileSync, statSync } from "node:fs";
import { extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

// The directory the Worker's static assets come from: a file at `public/<path>` is served at
// `/<path>`. The local run serves the same files with the same headers.
export const PUBLIC_DIR = new URL("../public/", import.meta.url);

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
 * Serves `public/` as the Worker's static assets would: a request whose path names a file gets
 * it, with the headers of every `_headers` rule that matches; anything else is left to the site.
 * Files whose name starts with `_` or `.` are configuration, not assets.
 */
export function staticAssets(root: URL = PUBLIC_DIR): (pathname: string) => Response | null {
  const rootPath = fileURLToPath(root);
  const rules = parseHeaders(readFileSync(new URL("_headers", root), "utf8"));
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
    const file = rootPath + segments.join(sep);
    try {
      if (!statSync(file).isFile()) return null;
    } catch {
      return null;
    }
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
