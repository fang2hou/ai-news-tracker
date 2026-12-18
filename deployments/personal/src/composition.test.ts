import assert from "node:assert/strict";
import { test } from "node:test";

import { entryRow } from "@tracker/engine/testing";

import { primaryTool } from "./composition.ts";

const release = (tags: string[], title: string) =>
  entryRow({ source: "changelog", key: title, tags, title });

test("Claude Code and Codex are the primary tools, and the ChatGPT apps on Codex's page are not", () => {
  assert.equal(primaryTool(release(["claude-code"], "Claude Code 2.1.345")), true);
  assert.equal(primaryTool(release(["chatgpt", "desktop-app"], "Codex CLI 0.175.0")), true);
  assert.equal(primaryTool(release(["chatgpt"], "Codex app 26.1204")), true);
  assert.equal(primaryTool(release(["chatgpt"], "ChatGPT for iOS 1.2026.336")), false);
  assert.equal(primaryTool(release(["can1357/oh-my-pi"], "oh-my-pi v19.6.0")), false);
  assert.equal(primaryTool(release(["antigravity"], "Antigravity App v2.40.0")), false);
  assert.equal(
    primaryTool(entryRow({ source: "hn", key: "1", tags: ["claude-code"], title: "Codex" })),
    false,
  );
});
