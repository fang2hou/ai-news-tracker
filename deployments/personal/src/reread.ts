import { parseArgs } from "node:util";

import {
  deliveryId,
  entryUrl,
  hashSchema,
  messageReached,
  pendingReread,
  requestReread,
  rereadDeliverySchema,
  routeId,
  routesFor,
  siteAddress,
} from "@tracker/engine";
import type {
  Delivery,
  Deployment,
  EngineStore,
  Entry,
  RereadDelivery,
  RereadOptions,
  Route,
} from "@tracker/engine";
import { AppError } from "@tracker/kernel";

export const REREAD_USAGE = `Usage: mise run reread -- [options] <entry>...

Reads entries again in production and lets the new result replace the old one.
An entry is its page's URL on the reader site or its 64-character id.

Options:
  --delivery auto|send|skip  auto (default): deliver when the verdict notifies and the route's
                             deadline has not passed, never a second message. send: also after
                             the deadline, and post an entry already posted again, marked as
                             updated. skip: leave the news channel alone.
  --model <target>           read with this one target of the chain instead of the chain, by its
                             provider/model name or the end of it (deepseek-v4.1-flash).
  --check                    show where the entries stand and change nothing.
  --yes                      do not ask before writing.
  --help                     show this text.`;

export interface RereadArgs {
  readonly ids: readonly string[];
  readonly options: RereadOptions;
  readonly check: boolean;
  readonly yes: boolean;
}

function usage(message: string): AppError {
  return new AppError("invalid_data", message);
}

// An entry as the operator names it: its page's URL on this site, or its id.
function entryIdOf(given: string, siteOrigin: string): string {
  if (hashSchema.safeParse(given).success) return given;
  const url = URL.parse(given);
  const address = siteAddress(siteOrigin);
  const prefix = `${address.base}/e/`;
  const id = url?.pathname.startsWith(prefix) === true ? url.pathname.slice(prefix.length) : "";
  if (url === null || url.origin !== address.origin || !hashSchema.safeParse(id).success) {
    throw usage(`${given} is neither an entry id nor an entry page on ${siteOrigin}`);
  }
  return id;
}

// The one pinnable target the operator named: its full name, or whole segments at its end.
function targetOf(given: string, pinnable: readonly string[]): string {
  const matches = pinnable.filter((name) => name === given || name.endsWith(`/${given}`));
  if (matches.length === 1 && matches[0] !== undefined) return matches[0];
  throw usage(
    `--model ${given} names ${matches.length === 0 ? "no" : "more than one"} target of the chain; ` +
      `use one of: ${pinnable.join(", ")}`,
  );
}

/** The command's arguments, or null when it was asked for its usage. */
export function parseRereadArgs(
  argv: readonly string[],
  context: { readonly siteOrigin: string; readonly pinnable: readonly string[] },
): RereadArgs | null {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        delivery: { type: "string" },
        model: { type: "string" },
        check: { type: "boolean" },
        yes: { type: "boolean" },
        help: { type: "boolean" },
      },
    });
  } catch (error) {
    throw usage(error instanceof Error ? error.message : "The arguments cannot be read");
  }
  const { values, positionals } = parsed;
  if (values.help === true) return null;
  if (positionals.length === 0) throw usage("Name at least one entry");
  const delivery = rereadDeliverySchema.safeParse(values.delivery ?? "auto");
  if (!delivery.success) throw usage("--delivery is auto, send or skip");
  const ids = [...new Set(positionals.map((given) => entryIdOf(given, context.siteOrigin)))];
  return {
    ids,
    options: {
      model: values.model === undefined ? null : targetOf(values.model, context.pinnable),
      delivery: delivery.data,
    },
    check: values.check === true,
    yes: values.yes === true,
  };
}

export interface RereadDeps {
  readonly store: EngineStore;
  readonly deployment: Deployment;
  // The migrations the database and this checkout do not share.
  migrations(): Promise<{
    readonly missing: readonly string[];
    readonly unknown: readonly string[];
  }>;
  now(): number;
  print(line: string): void;
  // Asks the operator; true only for an explicit yes.
  confirm(question: string): Promise<boolean>;
}

const iso = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/u, "Z");

function deliveryLine(delivery: Delivery): string {
  const message =
    delivery.providerMessageId === null ? "" : `, message ${delivery.providerMessageId}`;
  const update =
    delivery.reread === null
      ? ""
      : `, re-read ${delivery.reread.updated ? "post marked as updated" : "first post"}`;
  const dry = delivery.dryRun ? " (dry run)" : "";
  return `${delivery.output}: ${delivery.state}${dry} at ${iso(delivery.updatedAt)}${message}${update}`;
}

// What a re-read with `mode` will do on `route`, given the delivery the entry already has there.
export function predict(
  entry: Entry,
  route: Route,
  stored: Delivery | null,
  mode: RereadDelivery,
  at: number,
): string {
  if (mode === "skip") return "nothing is planned or changed (skip)";
  if (stored?.state === "pending" || stored?.state === "sending") {
    return "a send is already under way and stays as it is; it carries whatever document is current";
  }
  const reached = stored !== null && stored.state !== "skipped" && messageReached(stored);
  if (reached && mode === "auto") {
    return "nothing: a message was already posted, and auto never posts a second one (--delivery send posts the new result as a new message marked as updated)";
  }
  const deadline = route.deadline?.(entry) ?? null;
  if (mode === "auto" && deadline !== null && at >= deadline) {
    return `nothing: the route's deadline passed at ${iso(deadline)} (--delivery send delivers anyway)`;
  }
  const when = `if the new verdict notifies at tier ${route.minTier} or above`;
  if (route.dryRun === true) return `${when}: a dry run, nothing reaches the channel`;
  if (reached) return `${when}: posts a new message marked as updated; the earlier one stays`;
  return `${when}: posts a new message`;
}

async function describe(deps: RereadDeps, entry: Entry): Promise<string[]> {
  const { store } = deps;
  const reading = entry.readingId === null ? null : await store.getReading(entry.readingId);
  const verdict = (await store.listVerdicts(entry.id)).at(-1) ?? null;
  const deliveries = await store.listDeliveries(entry.id);
  const pending = pendingReread(entry);
  const lines = [
    `${entry.source} · ${entry.title}${entry.figure === null ? "" : ` (${entry.figure})`}`,
    `  ${entryUrl(deps.deployment.siteOrigin, entry.id)}`,
    `  status ${entry.status}, outcome ${entry.outcome ?? "none"}${entry.tier === null ? "" : ` tier ${entry.tier}`}, ` +
      `${entry.listedAt === null ? "not listed" : `listed since ${iso(entry.listedAt)}`}, ` +
      `revision ${entry.revision} (read ${entry.readRevision})`,
    reading === null
      ? "  reading: none"
      : `  reading: ${reading.document === null ? `nothing (${reading.nothingReason ?? ""})` : `"${reading.document.headline}"`} ` +
        `by ${reading.model} at ${iso(reading.createdAt)}`,
  ];
  if (verdict !== null) {
    lines.push(
      `  last verdict: ${verdict.outcome}${verdict.tier === null ? "" : ` tier ${verdict.tier}`} ` +
        `by ${verdict.rule.id} (${verdict.reasons.join(", ") || "no reasons"})`,
    );
  }
  for (const delivery of deliveries) lines.push(`  delivery ${deliveryLine(delivery)}`);
  if (pending !== null) {
    lines.push(
      `  a re-read is already waiting: requested ${iso(pending.requestedAt)}, ` +
        `model ${pending.model ?? "chain"}, delivery ${pending.delivery}`,
    );
  }
  return lines;
}

async function plan(deps: RereadDeps, entry: Entry, options: RereadOptions): Promise<string[]> {
  const at = deps.now();
  const lines = [
    `  will: read revision ${entry.revision + 1} with ${options.model ?? "the whole model chain"}, ` +
      `delivery ${options.delivery}`,
  ];
  if (entry.listedAt !== null) {
    lines.push(
      "  if the new reading finds nothing, the listed article and any message stay as they are;",
      "  if its verdict discards it, the page shows the new article, still listed, and no message changes",
    );
  }
  for (const route of routesFor(entry, deps.deployment.routes)) {
    const stored = await deps.store.getDelivery(await deliveryId(entry.id, route.to));
    lines.push(`  ${routeId(route)}: ${predict(entry, route, stored, options.delivery, at)}`);
  }
  return lines;
}

/**
 * Shows where each entry stands and what a re-read will do, asks, and records the requests: one
 * guarded write per entry. Nothing is written when any entry cannot be re-read. Returns the exit
 * code.
 */
export async function rereadCommand(deps: RereadDeps, args: RereadArgs): Promise<number> {
  const { missing, unknown } = await deps.migrations();
  if (missing.length > 0 || unknown.length > 0) {
    if (missing.length > 0) {
      deps.print(
        `The database lacks the migrations ${missing.join(", ")}: deploy the code that carries them first.`,
      );
    }
    if (unknown.length > 0) {
      deps.print(
        `The database has migrations this checkout does not know, ${unknown.join(", ")}: update the checkout.`,
      );
    }
    deps.print("Nothing was read or written.");
    return 1;
  }
  const sources = new Set(deps.deployment.sources.map((source) => source.id));
  const entries: Entry[] = [];
  const refusals: string[] = [];
  for (const id of args.ids) {
    const entry = await deps.store.getEntry(id);
    if (entry === null) {
      refusals.push(`${id}: no such entry`);
      continue;
    }
    deps.print("");
    for (const line of await describe(deps, entry)) deps.print(line);
    if (!sources.has(entry.source))
      refusals.push(`${id}: its source ${entry.source} is not deployed`);
    else if (entry.status === "reading")
      refusals.push(`${id}: being read now; try again once it settles`);
    else if (!args.check)
      for (const line of await plan(deps, entry, args.options)) deps.print(line);
    entries.push(entry);
  }
  deps.print("");
  if (refusals.length > 0) {
    for (const refusal of refusals) deps.print(`Cannot re-read ${refusal}`);
    if (!args.check) deps.print("Nothing was written.");
    return 1;
  }
  if (args.check) return 0;
  const question = `Re-read ${entries.length} ${entries.length === 1 ? "entry" : "entries"} in production?`;
  if (!args.yes && !(await deps.confirm(question))) {
    deps.print("Nothing was written.");
    return 1;
  }
  let failed = 0;
  for (const entry of entries) {
    const result = await requestReread(deps.store, entry.id, args.options, deps.now());
    if (result.kind === "requested") {
      deps.print(`${entry.id}: requested revision ${result.entry.revision}, due now`);
      continue;
    }
    failed += 1;
    const why =
      result.kind === "reading"
        ? "a read began in between; try again once it settles"
        : result.kind === "missing"
          ? "the entry is gone"
          : "it changed twice while writing; run the command again";
    deps.print(`${entry.id}: not requested, ${why}`);
  }
  deps.print("");
  deps.print("The next tick reads them within a minute or two. To see the result:");
  deps.print(`  mise run reread -- --check ${entries.map((entry) => entry.id).join(" ")}`);
  return failed === 0 ? 0 : 1;
}
