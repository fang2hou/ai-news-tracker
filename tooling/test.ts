import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(join(import.meta.dirname, ".."));
const selected = process.argv.slice(2).map((dir) => dir.replace(/\/+$/u, ""));
const packageGlobs =
  selected.length > 0 ? selected : ["packages/*", "platforms/*", "deployments/*"];

const temp = mkdtempSync(join(realpathSync(tmpdir()), "tracker-test-"));

// Test files share one process per package (`--test-isolation=none`) because the default
// isolation starts a child process per file, which the permission model has to forbid: a
// child process could do anything the permissions deny.
function sandboxed(args: readonly string[]): boolean {
  const child = spawnSync(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${root}/*`,
      `--allow-fs-read=${temp}/*`,
      `--allow-fs-write=${temp}/*`,
      ...args,
    ],
    { cwd: root, env: { TMPDIR: temp, CI: process.env["CI"] ?? "" }, stdio: "inherit" },
  );
  if (child.error !== undefined) throw child.error;
  return child.status === 0;
}

let ok = true;
try {
  ok = sandboxed(["tooling/offline-probe.ts"]);
  const packages = ok
    ? globSync(packageGlobs, { cwd: root, exclude: (name) => name === "node_modules" }).toSorted()
    : [];
  if (ok && selected.length > 0 && packages.length === 0) {
    process.stderr.write(`No package matches ${selected.join(", ")}.\n`);
    ok = false;
  }
  let ran = 0;
  for (const dir of packages) {
    const files = globSync(`${dir}/**/*.test.ts`, {
      cwd: root,
      exclude: (name) => name === "node_modules",
    }).toSorted();
    if (files.length === 0) continue;
    ran += 1;
    process.stdout.write(`\n${dir}\n`);
    ok = sandboxed(["--test", "--test-isolation=none", ...files]) && ok;
  }
  if (ok) process.stdout.write(`\nTests passed in ${ran} of ${packages.length} packages.\n`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
