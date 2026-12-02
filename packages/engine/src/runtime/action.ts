import { AppError, parse } from "@tracker/kernel";

import type { ActionContext } from "../action.ts";
import { identitySchema } from "../records.ts";
import type { Identity } from "../records.ts";
import { siteAddress, sitePath } from "../site.ts";
import { proposeEntry, sourceEntry } from "./entries.ts";
import { promote } from "./promote.ts";
import type { Runtime } from "./runtime.ts";

/**
 * What one action of a source runs with: its own state to read and write, the deployment's
 * secrets, who is asking, and the engine's entry operations. No model and no fetch.
 */
export function actionContext(
  rt: Runtime,
  sourceId: string,
  identity: Identity | null,
): ActionContext {
  const source = rt.sources.get(sourceId);
  if (source === undefined) {
    throw new AppError("not_found", `No source in the deployment has the id ${sourceId}`);
  }
  const { platform } = rt;
  const log = rt.log.child({ part: "action", source: source.id });
  const address = siteAddress(rt.deployment.siteOrigin);
  return {
    now: () => platform.clock.now(),
    locale: rt.deployment.locale,
    log,
    siteOrigin: address.origin,
    sitePath: (path) => sitePath(address, path),
    state: platform.state(source.id),
    secrets: platform.secrets,
    identity: identity === null ? null : parse(identitySchema, identity, "identity"),
    entries: {
      propose: (seed) => proposeEntry(rt, source, log, seed),
      get: (key) => sourceEntry(rt, source, key),
      async reading(key) {
        const entry = await sourceEntry(rt, source, key);
        if (entry === null || entry.readingId === null) return null;
        return platform.store.getReading(entry.readingId);
      },
      promote: (key, by) => promote(rt, source, key, by, log),
    },
  };
}
