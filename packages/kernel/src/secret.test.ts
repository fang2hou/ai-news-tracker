import assert from "node:assert/strict";
import { test } from "node:test";

import { sameSecret } from "./secret.ts";

test("a secret matches itself only, whatever the lengths", async () => {
  assert.equal(await sameSecret("correct horse", "correct horse"), true);
  assert.equal(await sameSecret("correct horse", "correct horsE"), false);
  assert.equal(await sameSecret("", "correct horse"), false);
  assert.equal(await sameSecret("correct horse battery", "correct horse"), false);
  assert.equal(await sameSecret("合言葉", "合言葉"), true);
});
