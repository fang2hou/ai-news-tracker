import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs, promisify } from "node:util";

import {
  digestItems,
  digestPeriod,
  entryUrl,
  issueBody,
  issueId,
  issueMessage,
  periodKeySchema,
} from "@tracker/engine";
import type {
  BlobStore,
  DigestItem,
  DigestOutcome,
  DigestPeriod,
  Issue,
  Secrets,
} from "@tracker/engine";
import { guardedFetch } from "@tracker/engine/egress";
import { AppError, consoleLogger, parse, systemClock } from "@tracker/kernel";
import { renderIssue } from "@tracker/output-discord";
import { d1EngineStore, dohResolver, migrate } from "@tracker/platform-cloudflare";
import { nodeSqliteDriver } from "@tracker/platform-cloudflare/node-sqlite";

import { z } from "zod";

import { composition } from "./composition.ts";

// Writes one digest issue on this machine, as the Worker would, from production data read with
// SELECT statements only. Nothing is written to production: the window's rows are copied into a
// local SQLite database, and the issue, its Discord message and its input go to files. With
// `--post`, the message is posted to the webhook in TEST_DISCORD_WEBHOOK, never the news channel.
//
//   node --env-file=<file with COMMAND_CODE_API_KEY> deployments/personal/src/write-issue.ts \
//     daily 2026-12-16 [--out <dir>] [--export <saved export.json>] [--post]

const DATABASE = "ai-news-tracker";
const BUCKET = "ai-news-tracker-blobs";
const LEASE_MS = 15 * 60_000;
const SETTLE_MARGIN_MS = 60_000;
const OUTPUT_LIMIT = 256 * 1024 * 1024;
const here = new URL("..", import.meta.url).pathname;
const run = promisify(execFile);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    export: { type: "string" },
    post: { type: "boolean", default: false },
  },
});
const [digestId, periodArg] = positionals;
const deployment = composition();
const digest = deployment.digests?.find((one) => one.id === digestId);
if (digest === undefined || periodArg === undefined) {
  const known = (deployment.digests ?? []).map((one) => one.id).join(", ");
  throw new AppError("invalid_config", `Usage: write-issue.ts <${known}> <YYYY-MM-DD>`);
}
const periodKey = parse(periodKeySchema, periodArg, "period");
const period = digestPeriod(digest.schedule, deployment.timeZone, periodKey);
const out = values.out ?? join(tmpdir(), "ai-news-tracker-issues");
mkdirSync(join(out, "blobs"), { recursive: true });
const name = `${digest.id}-${periodKey}`;
const log = consoleLogger({ level: "info" });

async function wrangler(args: readonly string[]): Promise<Buffer> {
  const { stdout } = await run("pnpm", ["exec", "wrangler", ...args], {
    cwd: here,
    encoding: "buffer",
    maxBuffer: OUTPUT_LIMIT,
  });
  return stdout;
}

// Only statements this script builds, and only SELECTs, ever reach production.
async function select(sql: string): Promise<Row[]> {
  if (!/^SELECT\s/u.test(sql)) throw new AppError("internal", "Only SELECT reaches production");
  const stdout = await wrangler([
    "d1",
    "execute",
    DATABASE,
    "--remote",
    "--json",
    "--command",
    sql,
  ]);
  const [result] = parse(executed, JSON.parse(stdout.toString("utf8")), "wrangler d1 output");
  return result?.results ?? [];
}

const rowSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
type Row = z.infer<typeof rowSchema>;
const executed = z.array(z.object({ results: z.array(rowSchema) }));
const exported = z.object({
  window: z.object({
    key: z.string(),
    windowStart: z.number(),
    windowEnd: z.number(),
    writeAt: z.number(),
    publishAt: z.number(),
    staleAt: z.number(),
  }),
  entries: z.array(rowSchema),
  readings: z.array(rowSchema),
  deliveries: z.array(rowSchema),
});
type Export = z.infer<typeof exported>;

async function exportWindow(window: DigestPeriod): Promise<Export> {
  const listed = `SELECT id FROM entries WHERE listed_at >= ${window.windowStart} AND listed_at < ${window.windowEnd}`;
  const ids = `SELECT reading_id FROM entries WHERE listed_at >= ${window.windowStart} AND listed_at < ${window.windowEnd}`;
  return {
    window,
    entries: await select(
      `SELECT * FROM entries WHERE listed_at >= ${window.windowStart} AND listed_at < ${window.windowEnd}`,
    ),
    readings: await select(`SELECT * FROM readings WHERE id IN (${ids})`),
    deliveries: await select(`SELECT * FROM deliveries WHERE entry_id IN (${listed})`),
  };
}

function load(db: DatabaseSync, table: string, rows: readonly Row[]): void {
  for (const row of rows) {
    const columns = Object.keys(row);
    const statement = db.prepare(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    );
    statement.run(...columns.map((column) => row[column] ?? null));
  }
}

// Evidence blobs are read from R2 once and kept beside the output.
const blobs: Pick<BlobStore, "get"> = {
  async get(key) {
    if (!/^[0-9a-f]{64}$/u.test(key)) return null;
    const cached = join(out, "blobs", key);
    if (!existsSync(cached)) {
      writeFileSync(
        cached,
        await wrangler(["r2", "object", "get", `${BUCKET}/${key}`, "--remote", "--pipe"]),
      );
    }
    return new Uint8Array(readFileSync(cached));
  },
};

const secrets: Secrets = {
  async get(secret) {
    const value = process.env[secret];
    if (value === undefined || value === "") {
      throw new AppError("secret_missing", `${secret} is not set in this process`);
    }
    return value;
  },
};

const exportPath = values.export ?? join(out, `${name}.export.json`);
const saved: Export = existsSync(exportPath)
  ? parse(exported, JSON.parse(readFileSync(exportPath, "utf8")), "saved export")
  : await exportWindow(period);
writeFileSync(exportPath, JSON.stringify(saved));

const db = new DatabaseSync(":memory:");
const driver = nodeSqliteDriver(db);
await migrate(driver, systemClock);
load(db, "entries", saved.entries);
load(db, "readings", saved.readings);
load(db, "deliveries", saved.deliveries);
const items = await digestItems(d1EngineStore(driver), period, log);

const transport = (input: string | URL | Request, init?: RequestInit) => fetch(input, init);
const fetchGuarded = guardedFetch({ transport, resolve: dohResolver(transport) });
const llmDeps = { secrets, fetch: fetchGuarded, clock: systemClock, log };
const llm = digest.llm === undefined ? deployment.llm(llmDeps) : digest.llm(llmDeps);
const started = Date.now();
const outcome: DigestOutcome = await digest.write(
  {
    now: () => Date.now(),
    deadline: started + LEASE_MS - SETTLE_MARGIN_MS,
    log,
    locale: deployment.locale,
    timeZone: deployment.timeZone,
    blobs,
    llm,
  },
  { window: period, items },
);
const elapsedMs = Date.now() - started;

function inputLine(item: DigestItem, index: number): string {
  const tier = item.entry.tier === null ? "-" : `t${item.entry.tier}`;
  const sent = item.delivered ? " sent" : "";
  return `${index + 1}. [${tier}${sent}] ${item.entry.origin.name}: ${item.document.headline}`;
}

// Characters without white space for Chinese and Japanese, words for English.
function length(text: string): number {
  return deployment.locale.id === "en"
    ? text.split(/\s+/u).filter(Boolean).length
    : text.replace(/\s/gu, "").length;
}

const report: Record<string, unknown> = {
  digest: digest.id,
  period: periodKey,
  window: {
    start: new Date(period.windowStart).toISOString(),
    end: new Date(period.windowEnd).toISOString(),
  },
  items: items.length,
  elapsedMs,
};
const lines: string[] = [];
if (outcome.kind === "nothing") {
  report["outcome"] = { kind: "nothing", reason: outcome.reason };
} else {
  const body = issueBody(outcome.body, items);
  const issue: Issue = {
    id: issueId(digest.id, periodKey),
    digest: digest.id,
    period: periodKey,
    windowStart: period.windowStart,
    windowEnd: period.windowEnd,
    publishAt: period.publishAt,
    staleAt: period.staleAt,
    state: "written",
    attempts: 1,
    wakeAt: null,
    body,
    skippedReason: null,
    itemCount: items.length,
    model: outcome.model,
    promptHash: outcome.promptHash,
    inputHash: outcome.inputHash,
    evidenceRef: outcome.evidenceRef,
    usage: outcome.usage,
    writtenAt: Date.now(),
    lastErrorCode: null,
    sendState: null,
    sendAttempts: 0,
    providerMessageId: null,
    sendErrorCode: null,
    createdAt: started,
    updatedAt: Date.now(),
    version: 1,
  };
  const payload = renderIssue(issueMessage(deployment, digest, issue), deployment.locale);
  writeFileSync(join(out, `${name}.discord.json`), JSON.stringify(payload, null, 2));
  const texts = [
    body.headline,
    body.lede ?? "",
    ...body.sections.flatMap((section) => [
      section.heading,
      ...section.paragraphs.map((paragraph) => paragraph.text),
    ]),
  ];
  report["outcome"] = { kind: "issue", model: outcome.model, usage: outcome.usage };
  report["length"] = length(texts.join("\n"));
  report["discordDescription"] = payload.embeds?.[0]?.description?.length ?? 0;
  report["body"] = body;
  lines.push(`# ${body.headline}`, "");
  if (body.lede !== null) lines.push(body.lede, "");
  for (const section of body.sections) {
    lines.push(`## ${section.heading}`, "");
    for (const paragraph of section.paragraphs) {
      lines.push(paragraph.text, "");
      const refs = paragraph.refs.map(
        (ref) => `[${ref.label}](${entryUrl(deployment.siteOrigin, ref.entry)})`,
      );
      if (refs.length > 0) lines.push(`↳ ${refs.join(" · ")}`, "");
    }
  }
  if (values.post) {
    const webhook = process.env["TEST_DISCORD_WEBHOOK"];
    if (webhook === undefined || webhook === "") {
      throw new AppError("secret_missing", "TEST_DISCORD_WEBHOOK is not set in this process");
    }
    const response = await fetch(`${webhook}?wait=true&with_components=true`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    report["posted"] = response.status;
  }
}
lines.push(
  "---",
  "",
  JSON.stringify({ ...report, body: undefined }),
  "",
  "Input, newest first:",
  "",
  ...items.map(inputLine),
);
writeFileSync(join(out, `${name}.md`), `${lines.join("\n")}\n`);
writeFileSync(join(out, `${name}.json`), JSON.stringify(report, null, 2));
log.info("write_issue.done", { out, name, outcome: outcome.kind, items: items.length, elapsedMs });
