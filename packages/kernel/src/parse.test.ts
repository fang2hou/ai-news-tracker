import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { AppError } from "./errors.ts";
import { parse } from "./parse.ts";

const schema = z.object({ name: z.string(), tags: z.array(z.string()) });

test("returns the parsed value", () => {
  assert.deepEqual(parse(schema, { name: "a", tags: ["x"] }, "entry"), { name: "a", tags: ["x"] });
});

test("throws a permanent AppError that names paths but not values", () => {
  const secret = "hunter2-hunter2";
  assert.throws(
    () => parse(schema, { name: 7, tags: [secret, 3] }, "entry"),
    (error: unknown) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.code, "invalid_data");
      assert.equal(error.kind, "permanent");
      assert.match(error.message, /^Invalid entry: name: /u);
      assert.match(error.message, /tags\.1: /u);
      assert.ok(!JSON.stringify([error.message, error.details]).includes(secret));
      return true;
    },
  );
});

test("caps the issues listed in the message", () => {
  const many = z.array(z.string());
  assert.throws(
    () => parse(many, [1, 2, 3, 4, 5, 6, 7], "list"),
    (error: unknown) => error instanceof AppError && error.message.endsWith("(and 2 more)"),
  );
});
