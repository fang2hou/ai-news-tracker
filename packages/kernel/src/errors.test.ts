import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError, ERROR_KINDS, isAppError } from "./errors.ts";

test("every code maps to exactly one known kind", () => {
  const kinds = new Set(["retryable", "permanent", "ambiguous"]);
  for (const [code, kind] of Object.entries(ERROR_KINDS)) {
    assert.ok(kinds.has(kind), `${code} has unknown kind ${kind}`);
  }
  assert.deepEqual(new Set(Object.values(ERROR_KINDS)), kinds);
});

test("an error takes its kind from its code and keeps cause and details", () => {
  const cause = new Error("socket closed");
  const error = new AppError("outcome_unknown", "send may have happened", {
    cause,
    details: { output: "news" },
  });
  assert.equal(error.kind, "ambiguous");
  assert.equal(error.code, "outcome_unknown");
  assert.equal(error.cause, cause);
  assert.deepEqual(error.details, { output: "news" });
  assert.equal(error.name, "AppError");
  assert.ok(error instanceof Error);
  assert.ok(isAppError(error));
  assert.ok(!isAppError(cause));
  assert.equal(new AppError("timeout", "slow").kind, "retryable");
  assert.equal(new AppError("ai_paused", "paused").kind, "retryable");
  assert.equal(new AppError("not_found", "gone").kind, "permanent");
});
