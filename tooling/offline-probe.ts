import { spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Attempt = () => unknown;

const denied: Readonly<Record<string, Attempt>> = {
  "fetch over the network": () => fetch("https://example.com/"),
  "DNS lookup": () => lookup("example.com"),
  "writing into the repository": () => writeFileSync("offline-probe.out", ""),
  "reading outside the repository": () => readFileSync(process.execPath),
  "starting a child process": () => {
    const child = spawnSync(process.execPath, ["--version"]);
    if (child.error !== undefined) throw child.error;
  },
};

function isDenied(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if ("code" in cause && cause.code === "ERR_ACCESS_DENIED") return true;
  }
  return false;
}

const problems: string[] = [];
for (const [name, attempt] of Object.entries(denied)) {
  try {
    await attempt();
    problems.push(`${name} was allowed`);
  } catch (error) {
    if (!isDenied(error)) problems.push(`${name} failed for another reason: ${String(error)}`);
  }
}
try {
  writeFileSync(join(mkdtempSync(join(tmpdir(), "probe-")), "file"), "");
} catch (error) {
  problems.push(`writing into the temp directory failed: ${String(error)}`);
}

if (problems.length > 0) {
  process.stderr.write(`The test sandbox is not enforced:\n  ${problems.join("\n  ")}\n`);
  process.exit(1);
}
