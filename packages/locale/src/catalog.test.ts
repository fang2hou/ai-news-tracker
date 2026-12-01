import assert from "node:assert/strict";
import { test } from "node:test";

import type { LocaleId } from "@tracker/engine";

import { catalogs } from "./catalog.ts";
import type { MessageKey } from "./catalog.ts";
import { placeholders } from "./label.ts";
import { pack } from "./pack.ts";

const ids = Object.keys(catalogs) as LocaleId[];
const reference = Object.keys(catalogs.en).toSorted();

test("covers exactly the three locales", () => {
  assert.deepEqual(ids.toSorted(), ["en", "ja", "zh-CN"]);
});

test("every locale has the same keys", () => {
  for (const id of ids) assert.deepEqual(Object.keys(catalogs[id]).toSorted(), reference, id);
});

test("every key resolves to a non-empty string in every locale", () => {
  for (const id of ids) {
    const resolved = pack(id);
    for (const key of reference) {
      const template = (catalogs[id] as Record<string, string>)[key];
      assert.equal(typeof template, "string", `${id} ${key}`);
      assert.notEqual(template?.trim(), "", `${id} ${key}`);
      const vars = Object.fromEntries(placeholders(template ?? "").map((name) => [name, "x"]));
      assert.equal(typeof resolved.label(key as MessageKey, vars), "string");
    }
  }
});

test("placeholders match across locales", () => {
  for (const key of reference) {
    const expected = placeholders((catalogs.en as Record<string, string>)[key] ?? "");
    for (const id of ids) {
      const template = (catalogs[id] as Record<string, string>)[key] ?? "";
      assert.deepEqual(placeholders(template), expected, `${id} ${key}`);
    }
  }
});

test("no string carries unresolved braces other than named placeholders", () => {
  for (const id of ids) {
    for (const [key, template] of Object.entries(catalogs[id])) {
      assert.ok(!/[{}]/u.test(template.replace(/\{[A-Za-z][A-Za-z0-9]*\}/gu, "")), `${id} ${key}`);
    }
  }
});

test("keys are namespaced by area", () => {
  for (const key of reference) assert.match(key, /^(site|card|writing)\./u);
});

test("no string names a company or an internal host", () => {
  for (const id of ids) {
    for (const [key, template] of Object.entries(catalogs[id])) {
      assert.doesNotMatch(template, /MUFG|JDD|Japan Digital Design|japan-d2|@/iu, `${id} ${key}`);
    }
  }
});
