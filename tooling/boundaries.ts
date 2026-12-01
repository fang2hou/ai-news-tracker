import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { basename, join } from "node:path";

const root = join(import.meta.dirname, "..");
const fixtures = "tooling/boundary-fixtures";
const rule = "eslint(no-restricted-imports)";

interface Diagnostic {
  readonly code: string;
  readonly filename: string;
}

const files = globSync(`${fixtures}/**/*.ts`, { cwd: root }).toSorted();
const expected = files.filter((file) => basename(file).startsWith("forbidden"));

const lint = spawnSync(join(root, "node_modules/.bin/oxlint"), ["-f", "json", fixtures], {
  cwd: root,
  encoding: "utf8",
});
if (lint.error !== undefined) throw lint.error;
const report = JSON.parse(lint.stdout) as { readonly diagnostics: readonly Diagnostic[] };

const flagged = new Set(
  report.diagnostics.filter((d) => d.code === rule).map((d) => d.filename.replaceAll("\\", "/")),
);
const problems = [
  ...expected.filter((file) => !flagged.has(file)).map((file) => `not rejected: ${file}`),
  ...[...flagged].filter((file) => !expected.includes(file)).map((file) => `rejected: ${file}`),
  ...report.diagnostics
    .filter((d) => d.code !== rule)
    .map((d) => `unrelated diagnostic ${d.code}: ${d.filename}`),
];
if (expected.length === 0 || expected.length === files.length) {
  problems.push("the fixtures need both forbidden and allowed files");
}

if (problems.length > 0) {
  process.stderr.write(`Import boundary fixtures failed:\n  ${problems.join("\n  ")}\n`);
  process.exit(1);
}
process.stdout.write(
  `Import boundaries hold: ${expected.length} forbidden fixtures rejected, ` +
    `${files.length - expected.length} allowed fixtures accepted.\n`,
);
