import { parse } from "@tracker/kernel";
import type { Json, Logger } from "@tracker/kernel";
import { z } from "zod";

import { entryId } from "../ids.ts";
import { identitySchema } from "../records.ts";
import type { Entry, Identity, RuleRef, Tier, Verdict } from "../records.ts";
import { routesFor } from "../routing.ts";
import { planDeliveries } from "./plan.ts";
import { appendVerdictOnce } from "./read.ts";
import { now } from "./runtime.ts";
import type { EngineSource, Runtime } from "./runtime.ts";

// The rule behind a verdict that publishes an entry because someone asked, whatever the source's
// own rule said. Its inputs name who asked.
export const PROMOTE_RULE: RuleRef = { id: "engine.promote", version: "1" };

const promotionInputsSchema = z.object({ by: identitySchema });

/** Who promoted the entry, when the verdict is a promotion. */
export function promotedBy(verdict: Pick<Verdict, "rule" | "inputs">): Identity | null {
  if (verdict.rule.id !== PROMOTE_RULE.id) return null;
  const inputs = promotionInputsSchema.safeParse(verdict.inputs);
  return inputs.success ? inputs.data.by : null;
}

// The highest floor among the routes the entry travels on, so it reaches each of them, and never
// below where it already stands.
function promotedTier(rt: Runtime, entry: Entry): Tier {
  const tiers: Tier[] = [
    entry.tier ?? 1,
    ...routesFor(entry, rt.deployment.routes).map((route) => route.minTier),
  ];
  return tiers.reduce((highest, tier) => (tier > highest ? tier : highest));
}

/**
 * Publishes and notifies an entry whatever its verdict said. See `ActionContext.entries.promote`
 * for the contract: the verdict comes first, as on a read, then the entry, then the deliveries,
 * each of which a repeated call finds already done.
 */
export async function promote(
  rt: Runtime,
  source: EngineSource,
  key: string,
  by: Identity,
  log: Logger,
): Promise<boolean> {
  const who = parse(identitySchema, by, "promoting identity");
  const { store } = rt.platform;
  const id = await entryId(source.id, key);
  // One retry: the compare-and-set loses only to a claim or a revision in between.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const entry = await store.getEntry(id);
    if (entry === null || entry.status === "reading" || entry.readingId === null) return false;
    const reading = await store.getReading(entry.readingId);
    if (reading === null || reading.document === null) return false;
    const tier = promotedTier(rt, entry);
    if (entry.outcome === "notify" && entry.tier !== null && entry.tier >= tier) {
      // Already published and notified on every route. Planning again only repairs a plan that a
      // crash cut short; it never adds a delivery that exists.
      await planDeliveries(rt, entry);
      return true;
    }
    const at = now(rt);
    const inputs: Json = { by: { id: who.id, name: who.name } };
    await appendVerdictOnce(rt, {
      entryId: entry.id,
      revision: reading.revision,
      readingId: reading.id,
      rule: PROMOTE_RULE,
      inputs,
      outcome: "notify",
      tier,
      reasons: ["promoted"],
      createdAt: at,
    });
    // A queued entry keeps its pending read, which can only keep or raise this standing.
    const next: Entry = {
      ...entry,
      status: entry.status === "queued" ? "queued" : "listed",
      outcome: "notify",
      tier,
      listedAt: entry.listedAt ?? at,
      updatedAt: at,
      version: entry.version + 1,
    };
    if (!(await store.updateEntry(next))) continue;
    log.info("engine.entry.promoted", { entry: id, tier });
    await planDeliveries(rt, next);
    return true;
  }
  return false;
}
