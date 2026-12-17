import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import {
  DEFAULT_TIMING,
  digestItems,
  entryUrl,
  issueBody,
  issueId,
  issueMessage,
} from "@tracker/engine";
import type {
  BlobStore,
  DigestItem,
  DigestOutcome,
  DigestPeriod,
  Issue,
  Original,
  Secrets,
} from "@tracker/engine";
import { guardedFetch } from "@tracker/engine/egress";
import { AppError, consoleLogger, parse, systemClock } from "@tracker/kernel";
import { proseFindings, readingLength } from "@tracker/digest";
import { renderIssue } from "@tracker/output-discord";
import { d1EngineStore, dohResolver, migrate } from "@tracker/platform-cloudflare";
import { nodeSqliteDriver } from "@tracker/platform-cloudflare/node-sqlite";

import { Agent, fetch as undiciFetch } from "undici";
import { z } from "zod";

import { ENGINE, composition } from "./composition.ts";
import { savedDraft, writeIssueArgs } from "./write-issue-args.ts";
import type { SavedDraft } from "./write-issue-args.ts";

// Writes one digest issue on this machine, as the Worker would, from production data read with
// SELECT statements only. Nothing is written to production: the window's rows are copied into a
// local SQLite database, and the issue, its Discord message and its input go to files. With
// `--post`, the message is posted to the webhook in TEST_DISCORD_WEBHOOK, never the news channel,
// and only for a digest with an output: the weekly report is never posted.
//
//   node --env-file=<file with COMMAND_CODE_API_KEY> deployments/personal/src/write-issue.ts \
//     daily 2026-12-16 [--out <dir>] [--export <saved export.json>] [--post]
//     [--draft <saved name.draft-N.json>] [--steps <n>]
//
// Every model answer is saved as it came, before any cleaning, as name.answer-<step>-<attempt>-<call>.json.
// `--draft` continues from a saved draft of the same digest and period at the step after the one
// that saved it, and `--steps` stops after that many steps.

const DATABASE = "ai-news-tracker";
const BUCKET = "ai-news-tracker-blobs";
const SETTLE_MARGIN_MS = 60_000;
const OUTPUT_LIMIT = 256 * 1024 * 1024;
const here = new URL("..", import.meta.url).pathname;
const run = promisify(execFile);

const deployment = composition();
const options = writeIssueArgs(process.argv.slice(2), deployment);
const { digest, periodKey, period } = options;
const resumed = options.draft === undefined ? null : savedDraft(options.draft, digest, periodKey);
const out = options.out ?? join(tmpdir(), "ai-news-tracker-issues");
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

const exportPath = options.export ?? join(out, `${name}.export.json`);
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
const releases = (source: string) =>
  deployment.sources.find((one) => one.id === source)?.releases === true;
const items = await digestItems(d1EngineStore(driver), period, log, releases);
const titles = new Map(
  items.flatMap((item) => (item.evidenceRef === null ? [] : [[item.evidenceRef, item] as const])),
);

// Node's own fetch stops waiting for response headers after 300 s, while the engine lets one model
// call wait as long as its target's limit, so model calls here go through a dispatcher without it.
const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
const transport: typeof fetch = async (input, init) => {
  const body = init?.body ?? undefined;
  if (body !== undefined && typeof body !== "string") {
    throw new AppError("internal", "The local transport only sends text bodies");
  }
  const response = await undiciFetch(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    {
      headers: [...new Headers(init?.headers).entries()],
      dispatcher,
      ...(init?.method === undefined ? {} : { method: init.method }),
      ...(body === undefined ? {} : { body }),
      ...(init?.redirect === undefined ? {} : { redirect: init.redirect }),
      ...(init?.signal === undefined ? {} : { signal: init.signal }),
    },
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: [...response.headers.entries()],
  });
};
const fetchGuarded = guardedFetch({ transport, resolve: dohResolver(transport) });
const llmDeps = { secrets, fetch: fetchGuarded, clock: systemClock, log };
const model = digest.llm === undefined ? deployment.llm(llmDeps) : digest.llm(llmDeps);
let answers = 0;
let attemptNumber = 1;
const llm: typeof model = {
  async object(request) {
    const result = await model.object(request);
    answers += 1;
    writeFileSync(
      join(out, `${name}.answer-${current}-${attemptNumber}-${answers}.json`),
      JSON.stringify(result, null, 2),
    );
    return result;
  },
};
// Every step of a digest that writes in steps runs here one after another, each with the deadline
// of a lease of its own and a retryable failure tried again from the same draft, as the engine
// runs them.
const read: { readonly step: number; readonly line: string }[] = [];
let current = 0;
async function original(sourceId: string, evidenceRef: string): Promise<Original | null> {
  const source = deployment.sources.find((one) => one.id === sourceId);
  if (source?.original === undefined) return null;
  const bytes = await blobs.get(evidenceRef);
  const found = bytes === null ? null : source.original(bytes);
  const size = (found?.text?.length ?? 0) + (found?.discussion.join("").length ?? 0);
  const item = titles.get(evidenceRef);
  const named =
    item === undefined
      ? evidenceRef
      : `${item.entry.origin.name}: ${item.entry.title} (${entryUrl(deployment.siteOrigin, item.entry.id)}`;
  read.push({ step: current, line: `${named}, ${size} characters of original)` });
  return found;
}

const DRAFT_STEPS = 16;
const writer = digest;
const started = Date.now();
const steps: { readonly step: number; readonly elapsedMs: number; readonly kind: string }[] = [];
const firstStep = resumed === null ? 1 : resumed.step + 1;
let draft: unknown = resumed === null ? null : resumed.draft;
let outcome: DigestOutcome | null = null;
async function attempt(step: number, number: number): Promise<DigestOutcome> {
  const stepStarted = Date.now();
  attemptNumber = number;
  answers = 0;
  try {
    const result = await writer.write(
      {
        now: () => Date.now(),
        deadline: stepStarted + ENGINE.issueLeaseMs - SETTLE_MARGIN_MS,
        lastAttempt: number >= DEFAULT_TIMING.issueAttempts,
        log: log.child({ step, attempt: number }),
        locale: deployment.locale,
        timeZone: deployment.timeZone,
        blobs,
        llm,
        original,
        window: async () => items,
      },
      { window: period, items: draft === null ? items : [], draft },
    );
    const elapsedMs = Date.now() - stepStarted;
    steps.push({ step, elapsedMs, kind: result.kind });
    log.info("write_issue.step", { step, attempt: number, kind: result.kind, elapsedMs });
    return result;
  } catch (error) {
    if (!(error instanceof AppError) || error.kind !== "retryable") throw error;
    if (number >= DEFAULT_TIMING.issueAttempts) throw error;
    steps.push({ step, elapsedMs: Date.now() - stepStarted, kind: `failed: ${error.code}` });
    log.warn("write_issue.step_failed", {
      step,
      attempt: number,
      code: error.code,
      message: error.message,
      details: error.details,
    });
    return attempt(step, number + 1);
  }
}
for (
  let step = firstStep;
  step <= DRAFT_STEPS && step < firstStep + (options.steps ?? DRAFT_STEPS) && outcome === null;
  step += 1
) {
  current = step;
  const result = await attempt(step, 1);
  if (result.kind === "draft") {
    ({ draft } = result);
    const kept: SavedDraft = { digest: digest.id, period: periodKey, step, draft };
    writeFileSync(join(out, `${name}.draft-${step}.json`), JSON.stringify(kept, null, 2));
  } else {
    outcome = result;
  }
}
if (outcome === null && options.steps === undefined) {
  throw new AppError("internal", `The writer did not finish in ${DRAFT_STEPS} steps`);
}
const elapsedMs = Date.now() - started;

function inputLine(item: DigestItem, index: number): string {
  const tier = item.entry.tier === null ? "-" : `t${item.entry.tier}`;
  const sent = item.delivered ? " sent" : "";
  return `${index + 1}. [${tier}${sent}] ${item.entry.origin.name}: ${item.document.headline}`;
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
  steps,
};
const lines: string[] = [];
if (outcome === null) {
  report["outcome"] = { kind: "stopped" };
} else if (outcome.kind === "nothing") {
  report["outcome"] = { kind: "nothing", reason: outcome.reason };
} else {
  const body = issueBody(outcome.body, new Set(items.map((item) => item.entry.id)));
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
    draftRef: null,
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
  report["length"] = readingLength(texts.join("\n"), deployment.locale.id);
  report["characters"] = texts.join("").replace(/\s/gu, "").length;
  report["discordDescription"] = payload.embeds?.[0]?.description?.length ?? 0;
  report["body"] = body;
  const findings = proseFindings(body);
  report["findings"] = findings;
  for (const finding of findings) log.warn("write_issue.prose_finding", { ...finding });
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
  if (options.post) {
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
  ...(read.length === 0
    ? []
    : [
        "Originals read, by step:",
        "",
        ...read.map((one) => `- step ${one.step}: ${one.line}`),
        "",
      ]),
  "Input, newest first:",
  "",
  ...items.map(inputLine),
);
writeFileSync(join(out, `${name}.md`), `${lines.join("\n")}\n`);
writeFileSync(join(out, `${name}.json`), JSON.stringify(report, null, 2));
log.info("write_issue.done", {
  out,
  name,
  outcome: outcome?.kind ?? "stopped",
  items: items.length,
  elapsedMs,
});
