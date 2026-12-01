import assert from "node:assert/strict";
import { test } from "node:test";

import { memorySecrets } from "./secrets.ts";

test("memorySecrets returns a known value and rejects an unknown name", async () => {
  const secrets = memorySecrets({ TOKEN: "value" });
  assert.equal(await secrets.get("TOKEN"), "value");
  await assert.rejects(secrets.get("OTHER"), { code: "secret_missing", kind: "permanent" });
});
