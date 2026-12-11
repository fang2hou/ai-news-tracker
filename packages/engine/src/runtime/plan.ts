import { deliveryId } from "../ids.ts";
import type { Route } from "../output.ts";
import type { Delivery, Entry, Tier } from "../records.ts";
import { routeId, routesFor } from "../routing.ts";
import { now } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";

const HOUR = 3_600_000;

async function planned(entry: Entry, tier: Tier, route: Route, at: number): Promise<Delivery> {
  const common = {
    id: await deliveryId(entry.id, route.to),
    entryId: entry.id,
    output: route.to,
    route: routeId(route),
    tier,
    attempts: 0,
    dryRun: route.dryRun ?? false,
    providerMessageId: null,
    lastErrorCode: null,
    notBefore: null,
    expiresAt: Math.min(at + route.expiresAfterHours * HOUR, route.deadline?.(entry) ?? Infinity),
    createdAt: at,
    updatedAt: at,
  };
  if (at >= common.expiresAt) return { ...common, state: "expired", skippedReason: null };
  return tier < route.minTier
    ? { ...common, state: "skipped", skippedReason: "below_tier" }
    : { ...common, state: "pending", skippedReason: null };
}

/**
 * Plans an entry's deliveries on every route it travels on. Idempotent: a delivery is unique per
 * entry and output, and the store writes only a missing row or revives a skipped one, so an
 * entry reaches an output at most once whichever route planned it first.
 */
export async function planDeliveries(rt: Runtime, entry: Entry): Promise<void> {
  if (entry.outcome !== "notify" || entry.tier === null) return;
  const at = now(rt);
  for (const route of routesFor(entry, rt.deployment.routes)) {
    const delivery = await planned(entry, entry.tier, route, at);
    const wrote = await rt.platform.store.insertDelivery(delivery);
    if (wrote && delivery.state === "pending") {
      await rt.platform.queue.send({ kind: "deliver", route: delivery.route });
    }
  }
}
