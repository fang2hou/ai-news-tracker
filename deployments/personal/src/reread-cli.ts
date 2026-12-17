import { execFile } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { promisify } from "node:util";

import { pinnableTargets } from "@tracker/llm";
import { d1EngineStore, migrationGap } from "@tracker/platform-cloudflare";

import { MODELS, SITE_ORIGIN, composition } from "./composition.ts";
import { REREAD_USAGE, parseRereadArgs, rereadCommand } from "./reread.ts";
import type { RereadArgs } from "./reread.ts";
import { D1_DATABASE, wranglerDriver } from "./wrangler-d1.ts";
import type { WranglerD1 } from "./wrangler-d1.ts";

// The operator's re-read command against production: see `reread.ts` and the runbook.

const run = promisify(execFile);
const deploymentDir = join(import.meta.dirname, "..");

const wrangler: WranglerD1 = async (sql) => {
  const args = ["--dir", deploymentDir, "exec", "wrangler", "d1", "execute", D1_DATABASE];
  try {
    const { stdout } = await run(
      "pnpm",
      [...args, "--remote", "--json", "--yes", "--command", sql],
      {
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return stdout;
  } catch (error) {
    // Wrangler exits non-zero and prints its error as JSON, which the driver reads.
    const stdout: unknown = Reflect.get(Object(error), "stdout");
    if (typeof stdout === "string" && stdout.trim() !== "") return stdout;
    throw error;
  }
};

async function confirm(question: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(`${question} Type yes to go on: `)).trim() === "yes";
  } finally {
    prompt.close();
  }
}

function parsed(): RereadArgs | null | undefined {
  try {
    return parseRereadArgs(process.argv.slice(2), {
      siteOrigin: SITE_ORIGIN,
      pinnable: pinnableTargets(MODELS),
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n\n`);
    process.stderr.write(`${REREAD_USAGE}\n`);
    process.exitCode = 2;
    return undefined;
  }
}

const args = parsed();
if (args === null) {
  process.stdout.write(`${REREAD_USAGE}\n`);
} else if (args !== undefined) {
  try {
    const db = wranglerDriver(wrangler);
    process.exitCode = await rereadCommand(
      {
        store: d1EngineStore(db),
        deployment: composition(),
        migrations: () => migrationGap(db),
        now: () => Date.now(),
        print: (line) => process.stdout.write(`${line}\n`),
        confirm,
      },
      args,
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
