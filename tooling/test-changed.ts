import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const workspaceGlobs = ["packages/*", "platforms/*", "deployments/*"];

interface Manifest {
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

function git(args: readonly string[]): string[] {
  const child = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (child.error !== undefined) throw child.error;
  if (child.status !== 0) throw new Error(`git ${args.join(" ")} failed:\n${child.stderr}`);
  return child.stdout.split("\n").filter((line) => line !== "");
}

function changedFiles(): string[] {
  const hasHead = spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: root });
  const tracked =
    hasHead.status === 0 ? ["diff", "--name-only", "--no-renames", "HEAD"] : ["ls-files"];
  return [...git(tracked), ...git(["ls-files", "--others", "--exclude-standard"])];
}

function workspaces(): Map<string, Manifest> {
  const dirs = globSync(workspaceGlobs, { cwd: root }).filter((dir) =>
    existsSync(join(root, dir, "package.json")),
  );
  return new Map(
    dirs.map((dir) => [
      dir,
      JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")) as Manifest,
    ]),
  );
}

function withDependents(
  changed: ReadonlySet<string>,
  all: ReadonlyMap<string, Manifest>,
): string[] {
  const dirByName = new Map([...all].map(([dir, manifest]) => [manifest.name, dir]));
  const dependents = new Map<string, string[]>();
  for (const [dir, manifest] of all) {
    const deps = { ...manifest.dependencies, ...manifest.devDependencies };
    for (const [name, range] of Object.entries(deps)) {
      const target = dirByName.get(name);
      if (target === undefined || !range.startsWith("workspace:")) continue;
      dependents.set(target, [...(dependents.get(target) ?? []), dir]);
    }
  }
  const selected = new Set(changed);
  const queue = [...changed];
  for (let dir = queue.pop(); dir !== undefined; dir = queue.pop()) {
    for (const dependent of dependents.get(dir) ?? []) {
      if (selected.has(dependent)) continue;
      selected.add(dependent);
      queue.push(dependent);
    }
  }
  return [...selected].toSorted();
}

const all = workspaces();
const changedPackages = new Set<string>();
let everything = false;
for (const file of changedFiles()) {
  const dir = file.split("/").slice(0, 2).join("/");
  if (all.has(dir)) changedPackages.add(dir);
  else if (!file.endsWith(".md")) everything = true;
}

const targets = everything ? [] : withDependents(changedPackages, all);
if (!everything && targets.length === 0) {
  process.stdout.write("No package changed; skipping tests.\n");
  process.exit(0);
}
process.stdout.write(
  everything
    ? "A file outside the packages changed; running every test.\n"
    : `Testing ${targets.join(", ")}.\n`,
);
const child = spawnSync(process.execPath, [join(root, "tooling/test.ts"), ...targets], {
  cwd: root,
  stdio: "inherit",
});
if (child.error !== undefined) throw child.error;
process.exit(child.status ?? 1);
