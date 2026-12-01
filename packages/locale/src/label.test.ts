import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { createLabel, placeholders } from "./label.ts";

const label = createLabel({
  plain: "Plain",
  greeting: "Hello {name}, you have {count} items",
  repeated: "{n} and {n}",
});

test("returns a string without placeholders unchanged", () => {
  assert.equal(label("plain"), "Plain");
});

test("fills every placeholder, numbers included, and ignores extra variables", () => {
  assert.equal(
    label("greeting", { name: "Ada", count: 3, unused: "x" }),
    "Hello Ada, you have 3 items",
  );
  assert.equal(label("repeated", { n: 0 }), "0 and 0");
});

test("throws on an unknown key, including names inherited from Object", () => {
  for (const key of ["missing", "toString", "constructor", "__proto__"]) {
    assert.throws(
      () => label(key),
      (error: unknown) => error instanceof AppError && error.code === "internal",
    );
  }
});

test("throws on a missing variable and names it", () => {
  assert.throws(
    () => label("greeting", { name: "Ada" }),
    (error: unknown) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.details?.["variable"], "count");
      assert.match(error.message, /"count"/u);
      return true;
    },
  );
  assert.throws(() => label("greeting"), AppError);
});

test("lists each placeholder once, sorted", () => {
  assert.deepEqual(placeholders("{b} {a} {b}"), ["a", "b"]);
  assert.deepEqual(placeholders("none"), []);
});
