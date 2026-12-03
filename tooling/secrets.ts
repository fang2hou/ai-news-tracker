import { spawnSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = realpathSync(join(import.meta.dirname, ".."));
const gitleaks = ["--redact", "--no-banner"];

function run(command: string, args: readonly string[], cwd: string): number {
  const child = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (child.error !== undefined) throw child.error;
  return child.status ?? 1;
}

// A range `<from>..<to>` scans the commits in it, so a secret added and removed again before a
// push or a merge is still found. Merge commits are diffed against their first parent, because
// git log shows no patch for them by default and a conflict resolution can add a secret. An
// unknown `<from>` (an all-zero or empty ref) scans what no remote has yet.
function scanCommits(range: string): number {
  const [from = "", to = ""] = range.split("..");
  if (to === "") throw new Error(`Expected <from>..<to>, got "${range}".`);
  const commits = /^0*$/u.test(from) ? `${to} --not --remotes` : `${from}..${to}`;
  const logOpts = `--diff-merges=first-parent ${commits}`;
  return run("gitleaks", ["git", ".", ...gitleaks, `--log-opts=${logOpts}`], root);
}

// gitleaks reads ignored files too, so a local `.dev.vars` or `.env.local` would fail every
// commit. Scanning a copy of the files Git tracks or would track keeps the scan to what can
// be committed, with the same command in the hook and in CI. Only regular files are copied:
// Git stores a symlink as its target path, not the content it points to.
// A path whose real location differs runs through a symlinked directory, out of what Git records.
function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile() && realpathSync(path) === path;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      ["ENOENT", "ENOTDIR"].includes(String(error.code))
    ) {
      return false;
    }
    throw error;
  }
}

function scanTree(): number {
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  if (listed.error !== undefined) throw listed.error;
  if (listed.status !== 0) throw new Error(`git ls-files failed:\n${listed.stderr}`);
  const snapshot = mkdtempSync(join(realpathSync(tmpdir()), "tracker-secrets-"));
  try {
    for (const file of listed.stdout.split("\0")) {
      if (file === "" || !isRegularFile(join(root, file))) continue;
      mkdirSync(join(snapshot, dirname(file)), { recursive: true });
      copyFileSync(join(root, file), join(snapshot, file));
    }
    return run("gitleaks", ["dir", ".", ...gitleaks], snapshot);
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

const range = process.argv[2];
process.exit(range === undefined ? scanTree() : scanCommits(range));
