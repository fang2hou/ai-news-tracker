import { describe, test } from "node:test";

import type { EngineStore } from "../store.ts";
import type { Make, StoreTest } from "./concurrency.ts";
import { deliveryContract } from "./store-deliveries.ts";
import { entryContract } from "./store-entries.ts";
import { issueContract } from "./store-issues.ts";
import { scheduleContract } from "./store-schedule.ts";

/**
 * Every documented rule of `EngineStore`, against any implementation. `make` is called once per
 * test and must return an empty store; the timeline and open incidents are global queries.
 */
export function engineStoreContract(name: string, make: Make<EngineStore>): void {
  const it: StoreTest = (title, body) => {
    test(title, async () => body(await make()));
  };
  describe(`EngineStore contract: ${name}`, () => {
    entryContract(it);
    deliveryContract(it);
    scheduleContract(it);
    issueContract(it);
  });
}
