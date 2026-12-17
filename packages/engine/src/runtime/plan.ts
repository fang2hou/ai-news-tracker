import { deliveryId } from "../ids.ts";
import type { Route } from "../output.ts";
import type { Delivery, DeliveryReread, Entry, RereadRequest, Tier } from "../records.ts";
import { routeId, routesFor } from "../routing.ts";
import { now } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";

const HOUR = 3_600_000;

// When a delivery planned at `at` expires: the route's lifetime, cut short by its deadline unless
// an operator asked to send anyway.
function expiry(entry: Entry, route: Route, at: number, mode: DeliveryReread["mode"]): number {
  const lifetime = at + route.expiresAfterHours * HOUR;
  return mode === "send" ? lifetime : Math.min(lifetime, route.deadline?.(entry) ?? Infinity);
}

async function planned(
  entry: Entry,
  tier: Tier,
  route: Route,
  at: number,
  reread: DeliveryReread | null = null,
): Promise<Delivery> {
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
    expiresAt: expiry(entry, route, at, reread?.mode ?? "auto"),
    createdAt: at,
    updatedAt: at,
    reread,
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

/**
 * Whether a message of this delivery may have reached readers: it was sent live or may have been,
 * or a re-read already planned it as an update of one, whatever became of that update.
 */
export function messageReached(row: Delivery): boolean {
  return (
    (row.state === "sent" && !row.dryRun) || row.state === "unknown" || row.reread?.updated === true
  );
}

/**
 * Plans the deliveries of an operator's re-read whose verdict stands on the entry. A route with no
 * delivery yet, or a skipped one, is planned as on a read. A settled delivery is planned again to
 * carry `readingId`: once per reading, so a replayed read plans nothing more, and never while
 * another send of it is under way. When a message of it may have reached readers, only `send`
 * plans it again, as a new post marked as an update; `auto` never makes a second message. `auto`
 * also leaves a delivery past the route's deadline as it is; `send` gives it the route's whole
 * lifetime from now.
 */
export async function planReread(
  rt: Runtime,
  entry: Entry,
  request: RereadRequest,
  readingId: string,
): Promise<void> {
  if (request.delivery === "skip" || entry.outcome !== "notify" || entry.tier === null) return;
  const { store, queue } = rt.platform;
  const mode = request.delivery;
  const at = now(rt);
  for (const route of routesFor(entry, rt.deployment.routes)) {
    const stored = await store.getDelivery(await deliveryId(entry.id, route.to));
    if (stored === null || stored.state === "skipped") {
      const first = await planned(entry, entry.tier, route, at, {
        readingId,
        mode,
        updated: false,
      });
      if ((await store.insertDelivery(first)) && first.state === "pending") {
        await queue.send({ kind: "deliver", route: first.route });
      }
      continue;
    }
    const expiresAt = expiry(entry, route, at, mode);
    const settled = stored.state !== "pending" && stored.state !== "sending";
    const updated = messageReached(stored);
    if (
      !settled ||
      stored.reread?.readingId === readingId ||
      (updated && mode !== "send") ||
      at >= expiresAt ||
      entry.tier < route.minTier
    ) {
      continue;
    }
    const next: Delivery = {
      ...stored,
      route: routeId(route),
      tier: entry.tier,
      state: "pending",
      skippedReason: null,
      attempts: 0,
      notBefore: null,
      expiresAt,
      dryRun: route.dryRun ?? false,
      providerMessageId: null,
      lastErrorCode: null,
      updatedAt: at,
      reread: { readingId, mode, updated },
    };
    if (await store.replanDelivery(stored, next)) {
      await queue.send({ kind: "deliver", route: next.route });
    }
  }
}
