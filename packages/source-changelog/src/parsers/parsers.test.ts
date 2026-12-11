import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { isAppError } from "@tracker/kernel";

import { htmlToMarkdown } from "./html.ts";
import { PARSERS } from "./index.ts";
import type { Release } from "./index.ts";

test("desktop mode selects exact official app topic tokens, not mobile, CLI or general updates", () => {
  const entries = PARSERS["openai-desktop"].parse(fixture("chatgpt.html.txt"));
  assert.deepEqual(
    entries.map((entry) => entry.marker),
    ["codex-2026-11-23-app", "codex-2026-11-19-app"],
  );
  const mixed = fixture("chatgpt.html.txt").replaceAll(
    'data-codex-topics="codex-app"',
    'data-codex-topics="general,codex-app"',
  );
  assert.deepEqual(PARSERS["openai-desktop"].parse(mixed), entries);
});

const fixture = (name: string): string =>
  readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");
const day = (month: number, date: number): number => Date.UTC(2026, month - 1, date);
const summary = (releases: readonly Release[]) =>
  releases.map(({ marker, label, surface, version, publishedAt }) => ({
    marker,
    label,
    surface,
    version,
    publishedAt,
  }));

test("Claude Code: every release on the saved page, newest first", () => {
  const releases = PARSERS.markdown.parse(fixture("claude-code.md"));
  assert.deepEqual(summary(releases), [
    {
      marker: "2.1.333",
      label: "2.1.333",
      surface: null,
      version: "2.1.333",
      publishedAt: day(11, 30),
    },
    {
      marker: "2.1.332",
      label: "2.1.332",
      surface: null,
      version: "2.1.332",
      publishedAt: day(11, 25),
    },
    {
      marker: "2.1.331",
      label: "2.1.331",
      surface: null,
      version: "2.1.331",
      publishedAt: day(11, 23),
    },
  ]);
});

test("Claude Code: notes run from the release line to the next release and no further", () => {
  const [newest, second, oldest] = PARSERS.markdown.parse(fixture("claude-code.md"));
  assert.ok(newest !== undefined && second !== undefined && oldest !== undefined);
  assert.ok(
    newest?.notes.startsWith("**2.1.333**\n\nNovember 30, 2026\n\n**Added**\n\n* Added REVIEW"),
  );
  assert.ok(!newest.notes.includes("2.1.332"));
  assert.ok(newest.notes.includes("**32 improvements**"), "count headings stay in the notes");
  assert.ok(second?.notes.startsWith("**2.1.332**\n\nNovember 25, 2026"));
  assert.ok(oldest?.notes.endsWith("in projects with many sessions"));
  assert.ok(!oldest.notes.includes("**2.1.330**"));
});

test("Claude Code: the page header and its quoted documentation index are not releases", () => {
  const releases = PARSERS.markdown.parse(fixture("claude-code.md"));
  assert.ok(releases.every((release) => !release.notes.includes("Documentation Index")));
  assert.ok(releases.every((release) => !release.notes.includes("claude --version")));
});

test("Claude Code: a bold version line with a suffix keeps its version and date", () => {
  const page = [
    "# Claude Code changelog",
    "",
    "**v2.1.334 (notes updated)**",
    "",
    "December 1, 2026",
    "",
    "* Added `/rewind`",
    "",
    "**2.1.333**",
    "",
    "November 30, 2026",
    "",
    "* Fixed a crash",
    "",
    "**2.2.0-beta.1**",
    "",
    "* A prerelease",
  ].join("\n");
  assert.deepEqual(summary(PARSERS.markdown.parse(page)), [
    {
      marker: "v2.1.334 (notes updated)",
      label: "v2.1.334 (notes updated)",
      surface: null,
      version: "2.1.334",
      publishedAt: day(12, 1),
    },
    {
      marker: "2.1.333",
      label: "2.1.333",
      surface: null,
      version: "2.1.333",
      publishedAt: day(11, 30),
    },
    {
      marker: "2.2.0-beta.1",
      label: "2.2.0-beta.1",
      surface: null,
      version: "2.2.0-beta.1",
      publishedAt: null,
    },
  ]);
});

test("Antigravity: releases grouped by surface, each surface's notes ending at the next surface", () => {
  const releases = PARSERS.markdown.parse(fixture("antigravity.md"));
  const surfaces = [...new Set(releases.map((release) => release.surface))];
  assert.deepEqual(surfaces, [
    "Antigravity App",
    "Antigravity CLI",
    "IDE Extensions",
    "Antigravity SDK",
    "Antigravity IDE",
  ]);
  assert.deepEqual(
    summary(releases.filter((release) => release.surface === "Antigravity CLI")),
    [
      ["1.5.16", 24],
      ["1.5.15", 23],
      ["1.5.14", 21],
    ].map(([version, date]) => ({
      marker: `Antigravity CLI v${String(version)}`,
      label: `Antigravity CLI v${String(version)}`,
      surface: "Antigravity CLI",
      version: String(version),
      publishedAt: day(11, Number(date)),
    })),
  );
  const lastApp = releases.filter((release) => release.surface === "Antigravity App").at(-1);
  assert.equal(lastApp?.version, "2.35.2");
  assert.ok(!lastApp.notes.includes("## Antigravity CLI"));
  assert.ok(lastApp.notes.startsWith("### [v2.35.2]"));
});

test("Antigravity: a feature heading inside a release is part of its notes", () => {
  const page = [
    "## Antigravity App",
    "",
    '### [v2.36.0](/releases?tab=hub&version=2.36.0 "View release 2.36.0")',
    "",
    "Latest",
    "",
    "November 27, 2026",
    "",
    "### Feature heading",
    "",
    "Notes.",
  ].join("\n");
  const [release] = PARSERS.markdown.parse(page);
  assert.equal(release?.label, "Antigravity App v2.36.0");
  assert.equal(release.publishedAt, day(11, 27));
  assert.ok(release.notes.endsWith("### Feature heading\n\nNotes."));
});

test("ChatGPT: every entry by anchor, with its date, title and version", () => {
  const releases = PARSERS.openai.parse(fixture("chatgpt.html.txt"));
  assert.deepEqual(
    summary(releases),
    [
      ["github-release-456141969", "Codex CLI 0.172.0", "0.172.0", 24],
      ["codex-2026-11-23-app", "Codex app 26.1120", "26.1120", 23],
      ["codex-2026-11-19-app", "Codex app 26.1117", "26.1117", 19],
      ["codex-2026-11-18-mobile", "ChatGPT for iOS 1.2026.314", "1.2026.314", 18],
      ["codex-gpt-62-astra", "GPT-6.2 Astra and GPT-6.2 Sol in Work and Codex", null, 17],
      ["github-release-449266447", "Codex CLI 0.169.1", "0.169.1", 17],
    ].map(([marker, label, version, date]) => ({
      marker,
      label,
      surface: null,
      version,
      publishedAt: day(11, Number(date)),
    })),
  );
});

test("ChatGPT: notes are the entry's article as Markdown, without the title or copy button", () => {
  const app = PARSERS.openai.parse(fixture("chatgpt.html.txt"))[1];
  assert.equal(
    app?.notes,
    [
      "### New features",
      "",
      "- Open a CSV file to preview it as a table. Select **View source** to edit it in the same tab.",
      "- When you open another Markdown file, the editor remembers whether you last used source or preview.",
      "",
      "### Performance improvements and bug fixes",
      "",
      "- On Windows, branch reviews now count changed files and lines correctly when many files have long paths.",
      "- Fixed an issue that prevented some HTML files with large embedded images or videos from opening in preview.",
    ].join("\n"),
  );
});

test("ChatGPT: an entry without a date or title fails the page", () => {
  const broken = '<ul><li id="x-1" data-product="codex"><h3><span>Title</span></h3></li></ul>';
  assert.throws(
    () => PARSERS.openai.parse(broken),
    (error) => isAppError(error) && error.code === "invalid_response",
  );
  assert.deepEqual(PARSERS.openai.parse("<h2>No changelog</h2>"), []);
});

test("generic: headings of any level, newest first by position", () => {
  const page = "# 3.0.0\n\nBig release.\n\n## 2.9.1\n\nFixes.\n\n#### Not a release\n";
  assert.deepEqual(
    PARSERS.generic.parse(page).map(({ marker, version, notes }) => ({ marker, version, notes })),
    [
      { marker: "3.0.0", version: "3.0.0", notes: "# 3.0.0\n\nBig release." },
      {
        marker: "2.9.1",
        version: "2.9.1",
        notes: "## 2.9.1\n\nFixes.\n\n#### Not a release",
      },
    ],
  );
});

test("generic: falls back to dated release lines in flattened text", () => {
  const releases = PARSERS.generic.parse(
    "<div>2026-11-24 Codex CLI 0.172.0 Faster startup. 2026-11-20 Codex CLI 0.171.0 Fixes.</div>",
  );
  assert.deepEqual(summary(releases), [
    {
      marker: "Codex CLI 0.172.0",
      label: "Codex CLI 0.172.0",
      surface: null,
      version: "0.172.0",
      publishedAt: day(11, 24),
    },
    {
      marker: "Codex CLI 0.171.0",
      label: "Codex CLI 0.171.0",
      surface: null,
      version: "0.171.0",
      publishedAt: day(11, 20),
    },
  ]);
});

test("htmlToMarkdown keeps structure and drops chrome", () => {
  assert.equal(
    htmlToMarkdown(
      [
        "<h3>New &amp; improved</h3><p>Run <code>codex --resume</code>.</p>",
        "<ol><li>One<ul><li>Nested</li></ul></li><li>Two<br>lines</li></ol>",
        "<pre><code>npm i -g x\nx --help</code></pre>",
        '<button>Copy</button><svg><path d="M0"/></svg><script>alert(1)</script>',
        '<p>See <a href="https://example.com">the docs</a> &#x2014; <em>now</em>.</p>',
      ].join(""),
    ),
    [
      "### New & improved",
      "",
      "Run `codex --resume`.",
      "",
      "1. One",
      "  - Nested",
      "2. Two",
      "lines",
      "",
      "```",
      "npm i -g x",
      "x --help",
      "```",
      "",
      "See the docs — *now*.",
    ].join("\n"),
  );
});
