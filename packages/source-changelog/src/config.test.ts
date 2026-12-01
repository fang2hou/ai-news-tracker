import assert from "node:assert/strict";
import { test } from "node:test";

import { isAppError } from "@tracker/kernel";

import { changelog, page } from "./index.ts";
import { CATEGORY_LABELS } from "./labels.ts";
import { CATEGORIES } from "./prompt.ts";

const claude = page("claude-code", {
  label: "Claude Code",
  pageUrl: "https://code.claude.com/docs/en/changelog",
  fetchUrl: "https://code.claude.com/docs/en/changelog.md",
});

test("a product is one page() line, and the source takes its defaults", () => {
  const source = changelog({ watch: [claude] });
  assert.equal(source.id, "changelog");
  assert.equal(source.pollEveryMinutes, 30);
  assert.deepEqual(source.rule, { id: "changelog.release", version: 'r1:{"freshHours":168}' });
  assert.deepEqual(claude, {
    kind: "page",
    id: "claude-code",
    label: "Claude Code",
    pageUrl: "https://code.claude.com/docs/en/changelog",
    fetchUrl: "https://code.claude.com/docs/en/changelog.md",
    surfaces: [],
    parser: "markdown",
    icon: null,
  });
  const plain = page("tool", { label: "Tool", pageUrl: "https://tool.example.com/changes" });
  assert.equal(plain.fetchUrl, plain.pageUrl);
});

function invalid(watch: unknown[], extra: object = {}): void {
  assert.throws(
    () => changelog({ watch, ...extra } as Parameters<typeof changelog>[0]),
    (error) => isAppError(error) && error.code === "invalid_config" && error.kind === "permanent",
  );
}

test("an invalid configuration throws invalid_config at startup", () => {
  invalid([]);
  invalid([claude, claude]);
  invalid([{ ...claude, id: "Claude Code" }]);
  invalid([{ ...claude, pageUrl: "http://code.claude.com/docs" }]);
  invalid([{ ...claude, fetchUrl: "https://code.claude.com/docs#top" }]);
  invalid([{ ...claude, fetchUrl: "https://user:pw@code.claude.com/docs" }]);
  invalid([{ ...claude, parser: "rss" }]);
  invalid([{ ...claude, label: " " }]);
  invalid([{ ...claude, icon: "/assets/../icons/claude.svg" }]);
  invalid([{ ...claude, icon: "assets/icons/claude.svg" }]);
  invalid([claude], { pollEveryMinutes: 1 });
  invalid([claude], { freshHours: 0 });
  invalid([claude], { minRevisionChars: 0 });
});

test("every locale has a label for every category", () => {
  for (const [locale, labels] of Object.entries(CATEGORY_LABELS)) {
    assert.deepEqual(Object.keys(labels).toSorted(), [...CATEGORIES].toSorted(), locale);
    for (const label of Object.values(labels)) assert.ok(label.trim().length > 0, locale);
  }
  assert.deepEqual(Object.keys(CATEGORY_LABELS).toSorted(), ["en", "ja", "zh-CN"]);
});

test("the source names itself for the timeline filter in every locale", () => {
  const source = changelog({ watch: [claude] });
  assert.deepEqual(source.title, { en: "Releases", ja: "リリース", "zh-CN": "发布" });
  assert.ok(source.explain !== undefined);
  assert.ok(source.panels?.timeline !== undefined);
});
