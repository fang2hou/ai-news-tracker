import assert from "node:assert/strict";
import { test } from "node:test";

import { cutInCodeSpan } from "./cut.ts";

// Points GLM and DeepSeek returned with a normal stop and valid JSON, cut at a quote inside a
// code span.
const CUT = [
  "新增 后台 `task` 调用支持 `wake:",
  "装不上修复内核时的缓解是禁掉模块加载：`echo",
  "支持 MCP 2026-07-28 无状态协议：拒绝 `initialize` 的服务器会自动使用该版本；在 `mcp.json` 设置 `",
  "在 `mcp.json` 设置 `¥",
  "Windows 上 Git Bash 等 `bash.exe` 的 `getShellConfig()` 现在返回 `commandTransport: ",
  "修复 xterm `modifyOtherKeys` 终端（tmux、VS Code 等）里对话框和搜索框打不出大写字母、`",
  "MCP `command` 里内嵌参数（如 ` ,",
  "`getShellConfig()`がWindowsの`bash.exe`（Git Bashなど、WSLランチャー以外）で`commandTransport: ",
  "Windowsで引数を埋め込んだMCP `command`（`",
  "On Windows, `getShellConfig()` now returns `commandTransport: ",
  "Fixed uppercase letters, `",
];

// Whole text with a backtick as content, a legacy command substitution, or a span that holds one.
const WHOLE = [
  "修复在反引号 ` 后无法补全继承路径或使用 @ 补全的问题。",
  "修复在反引号 ` 后无法补全继承路径或使用 @ 补全的问题",
  "修复 xterm 终端里对话框打不出大写字母、`和`:` 等上档字符的问题；`/tree` 搜索也一并修复。",
  "修复 tmux 等终端里打不出大写字母、`和 的问题；`/tree` 搜索也一并修复。",
  "バッククォート ` の後で補完が効かない問題を修正しました。",
  "バッククォート ` の後で補完が効かない",
  "Fixed completion after a literal backtick ` in the prompt.",
  "Autocomplete breaks after a literal ` character",
  "Fixed completion after a literal backtick (`).",
  "Replace legacy `` `date` `` substitution with `$(date)`.",
  "Old scripts use echo `date` to print the time.",
  "Type `` ` `` to open a code span.",
  "An escaped \\` stays literal.",
  'Set `"protocol": "2026-07-28"` in `mcp.json`.',
  "4512`",
  "",
  "反引号 ` 后可补全 `@`",
  "補完キー［`］",
  "補完キー「`｣",
  "補完キーは `｡",
];

// Whole text that ends by showing a backtick has the same bytes as a cut. The client only tries
// the next model for it and keeps it when no model answers otherwise.
const LOOKS_CUT = ["继承路径和 `@` 补全现在也支持反引号 `", "补全键：反引号 `"];

test("text that ends inside a code span it opened is cut", () => {
  for (const text of CUT) assert.equal(cutInCodeSpan(text), true, text);
});

test("a backtick as content, or one inside a closed span, is not a cut", () => {
  for (const text of WHOLE) assert.equal(cutInCodeSpan(text), false, text);
});

test("whole text that ends by showing a backtick reads as a cut", () => {
  for (const text of LOOKS_CUT) assert.equal(cutInCodeSpan(text), true, text);
});
