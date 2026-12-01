# Changelog

Track new features, improvements, and bug fixes across Google Antigravity surfaces, including the Antigravity App, Antigravity CLI, the Antigravity SDK, and Antigravity IDE.

New versions roll out gradually and may take a few days to reach all users.

## Antigravity App

### [v2.37.0](/releases?tab=hub&version=2.37.0 "View release 2.37.0")

Latest

November 30, 2026

### Model selector upgrade prompts and drag-in links and conversations

This release adds plan upgrade prompts to the model selector and resolves links and conversations you drag into the message box. It includes 4 improvements and 7 fixes.

**Improvements:**

*   Updated the model selector to group models that are not included in your current plan under an upgrade prompt and show your current plan with an upgrade button in its footer. This appears only on plans that have an upgrade available.
*   Updated the View Usage panel in the model selector to highlight any quota with 20% or less remaining, and to show an upgrade option when a quota is running low on plans that have an upgrade available.
*   Updated dragged links in the message box to show their titles the same way pasted links do, and added support for dragging a conversation from the sidebar into the message box to mention it.
*   Stopped suggesting plugins on the home screen or offering to add them from chat when an organization administrator disables the Marketplace, and updated plugin suggestions in chat to explain why they are unavailable.

**Fixes:**

*   Fixed an issue where conversations with a very large number of artifact files could stall for several seconds before every turn.
*   Fixed an issue where pressing Send or Stop right after speaking quickly could cut the last word or two from your dictated prompt.
*   Fixed an issue where the agent's reply could stay hidden inside the collapsed Worked for section when an MCP App appeared at the end of the same turn.
*   Fixed an issue where some emoji and words in Persian, Urdu, Hindi, and Malayalam in your prompts were altered before they reached the agent.
*   Fixed an issue where an Always allow rule that your organization's administrator had blocked could be restored during a turn and approve an action without asking.
*   Fixed an issue where a plugin that needs sign-in showed no sign-in button and no explanation when its authorization link was missing. The plugin page now shows a notice with a Try again button.
*   Fixed an issue where the Swarm panel could get stuck on Reconnecting in long-running swarms with hundreds of members.

---

### [v2.36.0](/releases?tab=hub&version=2.36.0 "View release 2.36.0")

November 27, 2026

### Floating composer in maximized panels, Auto mode edits, and voice context

This release adds a floating composer with live status inside maximized side panels, expands Auto mode to approve safe file edits outside your current project, and carries spoken context from ended voice calls into local conversations. It includes 13 improvements and 26 fixes.

**Improvements:**

*   Added a floating composer pill at the bottom of maximized side panels with a live status bar showing agent progress, unread replies, and saved drafts; expand it to send follow-ups or start dictation without leaving the maximized view.
*   Expanded Auto mode to automatically approve safe file edits in other version-controlled repositories and non-replacing file additions outside your current project without prompting for confirmation.
*   Carried spoken context from live voice calls that end before handoff into the local conversation so the agent remembers what you discussed.
*   Added discovery for custom skills stored in `~/.agents/skills`, with skills in `~/.gemini` taking precedence if two skills share the same name.
*   Kept disabled plugin and Marketplace controls visible in Customizations as grayed-out options with an explanation tooltip when an organization administrator turns them off, while built-in plugins continue to work.
*   Enabled authorizing cloud automations for remote agents directly from the desktop app using a Google sign-in prompt that opens in your system browser.
*   Organized app logo menu actions on Windows and Linux into dedicated File and Zoom submenus.
*   Updated the Installed tab in Customizations to display up to 16 plugins initially and reveal all remaining installed plugins at once when you select See more.
*   Rendered LaTeX mathematical equations in subagent replies inside the main conversation thread instead of displaying raw TeX markup.
*   Requested offline access during OAuth sign-in for MCP servers that support it, allowing refresh tokens to be issued automatically and reducing repeated sign-in prompts.
*   Added a dashed circle icon alongside strikethrough text for skipped steps in task checklists so they stand out clearly from pending steps.
*   Displayed a standalone info icon with a hover tooltip for models with descriptions in the model selector even when they do not have a status badge.
*   Reduced disk reads and memory usage when updating conversation summaries during active turns.

**Fixes:**

*   Fixed an issue where typing `localhost` or a local port into the built-in browser address bar defaulted to HTTPS and failed to load local HTTP development servers.
*   Fixed an issue where the default Open Keyboard Shortcuts binding did not work on macOS by changing it to `Option+Cmd+/` and removing the unreachable `?` shortcut.
*   Fixed an issue where selecting the same model for both Orchestrator planner and executor fell back to a different default model instead of running as a single agent on the chosen model.
*   Fixed an issue where selecting System default as your microphone could open a previously used physical microphone instead of following your operating system's default input device.
*   Fixed an issue where LaTeX equations containing `\label` commands failed to render and displayed an error banner.
*   Fixed an issue where unformatted shell variables in chat messages were mistakenly rendered as LaTeX math.
*   Fixed an issue where copying text from raw markdown and code viewers collapsed blank lines.
*   Fixed an issue where an empty organization prepaid wallet was misreported as a temporary model quota limit with retry prompts instead of showing a clear notice.
*   Fixed an issue where attaching a truncated or corrupt image could cause subsequent turns in the conversation to fail repeatedly.
*   Fixed an issue where long-running turns could fail with an authentication error when an OAuth token expired mid-session by preserving early token refresh and retrying once on expired credentials.
*   Fixed an issue where, on Windows, installed plugins were not found when the active project lived on a different drive than your `.gemini` directory.
*   Fixed an issue where failed plugin or skill actions showed error messages across other Customizations pages without a dismiss button and rendered in plain gray text.
*   Fixed an issue where hovering over a running conversation in the sidebar showed a Stop button instead of the Archive action, and restored hover Archive on sidebar conversations outside Inbox Mode.
*   Fixed an issue where an unsent message draft deleted in one tab or window could reappear when switching or closing another open tab.
*   Fixed an issue where sending an immediate follow-up or using Send Now behind an in-flight message could fail to cancel the active generation.
*   Fixed an issue where closing a maximized side panel or resizing the window could leave the conversation area blank.
*   Fixed an issue where Enterprise accounts saw an empty agent selector and could not open the in-app Give Feedback screen from the command palette.
*   Fixed an issue where allowing non-project file access under legacy permissions could bypass protections on sensitive configuration files.
*   Fixed an issue where typing quickly in the Add MCP Server search box could display stale results from an earlier query or clear the loading spinner early.
*   Fixed an issue where interrupted remote agent turns did not display an error card with a retry button.
*   Fixed an issue where Markdown tables repeatedly re-measured their columns during sidebar resize animations.
*   Fixed an issue where the collapsed Update Available icon in narrow windows had no tooltip on hover or keyboard focus.
*   Fixed an issue where the empty middle area of the New Conversation title bar could not be dragged to move the window.
*   Fixed an issue where opening a deep link to a specific setting failed to scroll to and highlight that row.
*   Fixed an issue where switching between conversations caused the conversation navigator rail to briefly flash.
*   Fixed an issue where dismissed onboarding suggestions containing commas could reappear after reloading the app.

---

### [v2.35.2](/releases?tab=hub&version=2.35.2 "View release 2.35.2")

November 25, 2026

### Switch models while a turn is running

This release lets you change the selected model while a conversation turn is running, with a tooltip clarifying when the change takes effect. It includes 1 fix.

**Fixes:**

*   Fixed an issue where the model selector was locked while a turn was running, preventing you from switching models before sending a /btw side question or follow-up message. The selector now stays interactive with a tooltip noting when the change takes effect.

---

## Antigravity CLI

### [v1.5.16](/releases?tab=cli&version=1.5.16 "View release 1.5.16")

Latest

November 24, 2026

### Live step checklist, `-r` resume alias, `~/.agents/skills` discovery, and Auto mode updates.

Version 1.5.16 introduces a live step checklist during multi-step turns, `-r` and `--resume` CLI flags, discovery of user-global skills in `~/.agents/skills`, and refined Auto mode permissions, alongside several fixes for macOS SSH keychain sign-in, `agy acp` subagent prompts, and Remote Control voice dictation.

**Improvements:**

*   Added `-r` and `--resume` command-line flag aliases for `--conversation` so you can resume a specific conversation by ID with `agy -r <id>` or `agy --resume <id>`.
*   Added a live step checklist under the status line above the prompt during multi-step interactive turns: when the agent tracks its steps with `update_steps`, the status line shows `N/M steps` (plus any skipped or failed count) and an open checklist of up to seven steps (`⋮ N earlier` and `⋮ N more` on longer lists) that hides automatically once all steps finish.
*   Added discovery of user-global skills in `~/.agents/skills`, so cross-tool Agent Skills appear in `/skills`, `/` autocomplete, and agent turns, with skills in `~/.gemini` taking precedence on name collisions.
*   Improved elapsed timers while the agent is working: the status line above the prompt now times thinking (`Thinking... 12s`) and each running tool (`Running command... 18s`) separately, resetting between phases and tools, and `Thought for <duration>` headers in the transcript now count only thinking time instead of including tool runs and response streaming.
*   Improved model quota tracking during turns lasting a minute or longer by refreshing your quota periodically while the agent streams, so `/usage`, `/quota`, and custom `statusLine` commands stay current before the turn finishes.
*   Improved the `full screen (altscreen)` rendering mode to keep the prompt bar anchored at the bottom of the terminal on new, short, or `Ctrl+L`\-cleared conversations instead of starting near the top and sliding down as messages arrive.
*   Changed Auto mode (the default `Agent Mode`) to allow creating or editing files outside the workspace without asking when the file is inside a version-controlled repository (such as Git, Jujutsu, or Mercurial) or when the change only adds new content (creating a new file, appending, or inserting text without replacing existing lines); previously Auto mode asked before every outside-workspace file write or edit. Overwriting or replacing lines outside a repository, hidden paths, VCS and hook metadata such as `.git` and `hooks.json`, and system and startup folders still ask for approval, and your `ask` and `deny` permission rules and organization policies still apply.
*   Changed `pluginControls.pluginsDisabled` in managed admin settings and Gemini Enterprise plugin controls to keep built-in plugins enabled while still blocking installed, workspace, and marketplace plugins and plugin commands; previously it disabled built-in plugins as well.

**Fixes:**

*   Fixed failed and timed-out shell commands showing a green status dot instead of a red one in `low` and `high` verbosity, `/thinking`, and expanded (`Ctrl+O`) transcript views, while keeping canceled commands gray.
*   Fixed typing a custom write-in answer to an agent or subagent question hiding the terminal cursor at the bottom of the screen and misplacing IME composition text (such as Korean, Japanese, or Chinese); the hardware cursor now tracks your editing position.
*   Fixed running `agy` over SSH on macOS always bypassing your existing macOS Keychain sign-in and asking you to sign in again; when your login Keychain is unlocked, `agy` now reuses it and falls back to file-based token storage when locked.
*   Fixed `agy acp` stalling for 60 seconds when a subagent or workflow agent requested tool approval or asked a question in `default` or `accept-edits` mode; subagent permission requests, form prompts, and questions now forward to the editor and route your answers back to the subagent.
*   Fixed `/swarm` board wakeup notifications being attributed to whichever swarm member last opened the swarm instead of `"system"`, which could cancel member-scoped timers early and crowd out coordinator instructions when a worker's conversation compacted.
*   Fixed voice dictation in the Remote Control browser view recording an audio file attachment instead of transcribing speech into the message box (and hiding the microphone button in comment boxes), or failing to start microphone capture under the browser's content security policy.
*   Fixed voice dictation failing or timing out when starting in long conversations with large file reads or command outputs, and stalling when stopping a recording in the Remote Control browser view after out-of-order audio chunks.
*   Fixed opening, playing, or downloading audio and video files larger than 20 MB (up to 200 MB) in remote conversations in the Remote Control browser view failing with `File exceeds the 20MB display limit`.
*   Fixed navigating back from a conversation to the mobile home screen in the Remote Control browser view resetting the projects and conversations list to the top instead of restoring your scroll position.

---

### [v1.5.15](/releases?tab=cli&version=1.5.15 "View release 1.5.15")

November 23, 2026

### Auto-compaction threshold controls, Remote Control UI refinements, and ACP session fixes.

Antigravity CLI 1.5.15 adds customizable auto-compaction thresholds across eligible models, updates default Orchestrator thinking effort and conversation retention policies, refines the Remote Control browser view and Tokyo Night color scheme, and resolves multiple issues with ACP session handling, `/config` rendering warnings, and `/btw` side questions.

**Improvements:**

*   Added an auto-compaction threshold row under the capacity header in `/context`, and updated `AGY_CLI_AUTO_COMPACT_OVERRIDE` to support all eligible models: pass a token count (`700000`), a `K` or `M` shorthand (`800K`, `0.5M`), or a percentage (`80%`) up to the model's context window to set when conversations compact, and see the active override in `/context` and `/model`.
*   Improved text contrast in the `tokyo night` color scheme so expanded thoughts, tool output, and dimmed hints stand apart from agent responses while staying easy to read.
*   Improved the project picker on the home screen and new-conversation panes of the Remote Control browser view: it now shows a flat, scrollable list of projects sorted by recency instead of a three-item `Recent` group and nested submenus, and when remote environments are available, places the `This Computer` / `Remote` picker ahead of the project picker to filter projects by environment, remember your last-used project in each one, and open local GitHub projects remotely from `Clone from This Computer`.
*   Improved the queued-messages card in the Remote Control browser view when the agent's main turn has finished but background work is still holding the queue: instead of `Sends after agent finishes working`, the header now shows `Waiting on ...` with the active subagent count and up to two non-daemon background task or timer titles, while daemon tasks such as dev servers don't hold the queue and `Send Now` still sends right away.
*   Improved permission prompts in the Remote Control browser view by bolding the target folder path, command pattern, or domain in "always allow" option labels, updating live when you edit the target, so the scope a rule grants stands out at a glance.
*   Changed the default thinking `Effort` for the `Orchestrator` row's `Planner` and `Executor` roles in `/model` to `high` when available (falling back to the model family's highest offered level otherwise); previously unset roles and newly selected model families defaulted to the family's highest level, such as `xhigh` or `max`. Your saved `"orchestrator"` choices in `settings.json` are unchanged.
*   Changed local conversation storage to keep all saved conversations in `~/.gemini/antigravity-cli/conversations` by default; previously the CLI pruned older saved conversations beyond the `500` most recent at startup.

**Fixes:**

*   Fixed `/btw` side questions in conversations using `Orchestrator` dropping plan-and-execute instead of inheriting your configured `Planner` and `Executor` models and thinking `Effort`.
*   Fixed `/config` showing a false `⚠ terminal does not support alt screen` warning under `Rendering Mode` in Windows PowerShell and Command Prompt consoles when `TERM` is unset.
*   Fixed `/config` running `Rendering Mode` warnings (such as `⚠ alt screen unavailable - run ssh -t`) into the setting description in dim text, saying `terminal "unknown"` when the terminal name is unavailable, and cutting off multi-line setting descriptions past three lines.
*   Fixed `agy acp` replying to `session/load` before finishing history replay (or cutting off replay after 2 seconds on long conversations), dropping active permission or question prompts when attaching to a running session, and returning JSON-RPC error `-32603` instead of `-32002` when a session ID does not exist.
*   Fixed `agy acp` skipping leading slash commands or skills (such as `/plan` or `/compact`) when the editor attached files, selections, images, or links ahead of the prompt text, dropping empty (`0`\-byte) attached files, and treating web URLs or line-range resource links as local file paths.
*   Fixed `agy acp` ending a `session/prompt` turn as soon as the agent's initial reply finished while non-daemon background tasks or subagents were still running; the turn now stays open across background wake-ups until that work finishes and reports the combined token usage, while daemon tasks such as dev servers still let the turn end right away.
*   Fixed `agy acp` leaving in-progress tool calls stuck open in the editor when a turn is interrupted or canceled with `session/cancel`, and omitting error messages on failed tool calls that produced no command or diff output.
*   Fixed splitting a terminal tab in the side panel of the Remote Control browser view reloading the terminal and losing its scroll position and focus, kept the oldest pane as the group's lead pane and tab title when new split panes are added, and moved off an exited terminal tab when another terminal opened at the same time.
*   Fixed the keyboard- and screen-reader-focusable `Load older messages` pill at the top of long conversations in the Remote Control browser view clipping against the mobile title bar, scrolling back to the bottom of the chat when focused or clicked, and letting `Esc` close an enclosing mobile drawer instead of dismissing the pill.

---

### [v1.5.14](/releases?tab=cli&version=1.5.14 "View release 1.5.14")

November 21, 2026

### Live thinking stream, swarm board overview, remote plan mode, and Orchestrator model controls

Antigravity CLI 1.5.14 adds `/thinking` for live thinking streaming, a live `Overview` section in `/swarm board`, `plan` mode for `--remote-agent` sessions, and configurable `Planner` and `Executor` models for the Orchestrator, alongside security and stability fixes.

**Improvements:**

*   Added `/thinking` (`/thinking [on|off]`, saved as `"showThinking"` in `settings.json` and off by default) to stream the model's full thinking live in the transcript while it thinks and keep finished thoughts expanded without pressing `Ctrl+O`.
*   Added a live `Overview` section to `/swarm board` on terminals at least 28 rows tall, showing the swarm's goal, overall task progress (`Overview · N of M tasks done` and any blocked count), and up to six workstream threads with status indicators for which workers are working, in review, waiting on a peer, failed, or done.
*   Added `plan` mode to `--remote-agent` sessions, so a remote agent can research and write a plan for your review before editing files or running commands: switch to it with `Shift+Tab`, start in it with `--mode plan`, or choose `plan` under `Agent Mode` on the `Remote Agent` tab of `/config`.
*   Added an `Agent Mode` setting (`default`, `accept-edits`, and `plan`) to the `Remote Agent` tab of `/config` in `--remote-agent` sessions: choosing a mode saves it as your default for new remote sessions and updates the current conversation, while `Shift+Tab` switches modes for the session without changing your saved default and `--mode` overrides a resumed conversation's saved mode.
*   Added a `Switch to RTL text direction` button to the header of Markdown (`.md`, `.markdown`) and `.txt` file tabs in the side panel of the Remote Control browser view, so right-to-left prose renders cleanly without paragraphs that start with English words snapping left, while code blocks and line numbers stay left-to-right.
*   Improved the `Orchestrator` row in `/model` on consumer plans in local sessions so you can pick both its `Planner` and `Executor` models and each one's thinking `Effort` (saved under `"orchestrator"` in `settings.json` and `--settings`): press `Tab` or `Shift+Tab` to move between `Planner`, `Executor`, and their `Effort` sliders, use `←` and `→` to change the focused choice, and see the active planner next to `Orchestrator` in the status line.
*   Improved expanded tool groups in `medium` verbosity: expanding a group with `Ctrl+O` or by clicking now keeps the summary header's colors, including red status markers on failed runs, instead of dimming it to gray, and indents the expanded tool calls behind a `│` gutter.
*   Improved permission prompts for creating or editing a file outside the workspace in the Remote Control browser view: the "always allow" options now suggest the enclosing repository or project folder (or the parent folder when there is none) instead of only that single file, while sensitive files such as `.env` or SSH keys and broad folders such as your home directory or `/tmp` stay limited to the exact file, and editing the target path in the prompt overrides the suggestion.
*   Improved turns that launch several subagents in a row in the Remote Control browser view: consecutive subagent launches now collapse into a single `Started N subagents` row (`Starting N subagents` while launching) that you can expand to see and open each subagent.
*   Changed Auto mode (the default `Agent Mode`) to allow reading files outside the workspace without asking for approval; previously Auto mode prompted before reading outside the workspace unless `Non-Workspace Access` was turned on in `/config`. Writing or editing files outside the workspace still asks for approval, and your `ask` and `deny` permission rules, protected configuration files such as `mcp_config.json`, other projects' conversations, and organization policies requiring outside-workspace file review still apply.

**Fixes:**

*   Fixed a security issue on Windows where network (UNC), device, and NT object paths in workspace permission rules, `@` file mentions, plugins, `sidecars.json`, and custom agents could trigger a lookup that sent Windows credentials to a remote host; those paths are now rejected without being accessed.
*   Fixed model responses that error out, are canceled, or are cut off partway through running partial tool calls from the incomplete response or resending that broken attempt on retry, which could make later turns fail with thinking-signature validation errors.
*   Fixed wide Markdown tables in agent responses cutting off column headers with `…` and squeezing text columns until words broke mid-word on narrow terminals; headers now wrap and columns are sized to keep words intact while breaking long paths and URLs.
*   Fixed `/plugin`, `agy plugin list`, `agy plugin enable`, and `agy plugin install` listing the wrong skills, subagents, MCP servers, and hooks for plugins whose `plugin.json` declares an Agent Plugins `$schema` (such as reading `mcp_config.json` instead of `mcp.json` or reporting `hooks.json` as hooks named `$schema` and `hooks`), and fixed the `agy plugin install` summary cutting off subagent names at a `.`.
*   Fixed `agy plugin install <plugin>@<marketplace>` failing with `unknown marketplace` when you connect with a `GEMINI_API_KEY` instead of a saved sign-in.
*   Fixed plugin suggestions in agent responses telling you `The <id> plugin needs you to sign in. Open /plugin to sign in.` with a raw marketplace catalog ID even when the plugin was not installed; they now say `Open /plugin to install or sign in to this plugin.`
*   Fixed the status line permanently showing a red `AI: Out of credits` warning when AI credits are enabled and your credit balance is `0`, even while normal model quota is still available; the status line now shows AI credits only when you have a positive balance.
*   Fixed `--remote-agent` sessions offering local-only and custom models that remote agents cannot run, and showing an unexplained error when a model is unavailable remotely: `/model` now marks models that remote agents don't support as `not available for remote agents` and omits local custom models, and requests with an unsupported model report `<model> isn't available for remote conversations yet. Choose another model and try again.`
*   Fixed pressing `Esc` right after submitting a message, while the CLI already showed `esc to cancel` during pre-send checks, failing to stop the message from being sent and running a full agent turn; canceling in that window now aborts the send and shows `Message not sent: canceled before it was sent`.
*   Fixed pressing `Esc` to cancel a turn while it is still tearing down clearing the `Interrupted` status hint and rejecting an immediate follow-up message with `executor has not processed the previous input yet`; the `Interrupted` hint now stays visible and follow-up messages queue until cancellation finishes.
*   Fixed command hooks in `hooks.json` on Linux and macOS leaving child processes running in the background after a hook times out or is canceled; stopping a hook now terminates its entire process group.
*   Fixed `run_workflow` failing with `workflow syntax error: 'return' outside function` when a Python workflow script ends with a top-level `return` statement; a trailing `return` is now evaluated as the workflow's result.
*   Fixed pressing `Stop` right after submitting a follow-up message in the Remote Control browser view, before the message finished sending, dropping your message; it is now put back in the message box with its `@` mentions, attachments, and review comments, after anything new you've started typing.
*   Fixed clicking `Send Now` on a queued message in the Remote Control browser view clearing or overwriting a draft, attachments, or review comments you were typing in the message box, and kept multiple `Send Now` clicks in order.
*   Fixed inline comments added to code and other non-Markdown artifacts in the side panel of the Remote Control browser view leaving the `Review` button at zero comments, missing comment-count badges in the sidebar and Overview Panel, and splitting into separate pills when you click `Proceed`.
*   Fixed the message box in the Remote Control browser view on iPhone either sliding behind the on-screen keyboard or floating with a blank gap above it in conversations, on the home screen, and in side-panel drawers such as subagent tabs.

---

## IDE Extensions

VS CodeVisual StudioJetBrainsZedXcodeEclipse

[Extension docs→](/docs/ide/extensions/vscode)

Model launch·November 18, 2026

### Gemini 4 Neon

Gemini 4 Neon is now available on Google AI Ultra, Google AI Pro, and Gemini Enterprise, and it's the default model if you haven't chosen one, with four thinking levels and Orchestrator (Neon) for planning with Gemini 4 Neon and implementing with Gemini 4 Hydrogen.

[ Read on the Antigravity blog](/blog/gemini-4-neon-in-google-antigravity)

---

### [v1.13.0](/docs/ide/extensions/vscode "View Visual Studio Code extension docs")

Latest

November 16, 2026

### Keybinding scheme selector, standardized shortcuts, voice dictation, file attachments, and inline diff fixes

Introduces a keybinding scheme selector in **Shortcuts** settings with standardized commands and shortcuts, adds microphone voice dictation and Explorer file attachment actions, and resolves image download, inline diff, authentication, and layout issues.

**Improvements:**

*   Keybinding Scheme Selector: Added a **Shortcuts** settings page with **VS Code Default** and **Antigravity (AGY) Style** schemes and a native shortcuts link.
*   Standardized Commands & Shortcuts: Added keyboard shortcuts for conversation search, settings, model selection, history navigation, and canceling generation under consistent command titles.
*   Voice Dictation Support: Added microphone capture support in the chat input for dictating prompts directly inside the extension.
*   Context Menu Attachment: Added **Antigravity: Add to Antigravity Chat** to Explorer menus, editor tabs, and `Ctrl+L` / `Cmd+L` without a selection.
*   Proxy Certificate Fallback: Added fallback support for standard Node.js trusted certificate environment variables during extension sign-in and proxy connections.
*   Turn Navigation Shortcuts: Added keyboard shortcuts (`Ctrl+Alt+[` / `Ctrl+Alt+]` or `Cmd+Option+[` / `Cmd+Option+]`) to jump between conversation prompts.
*   Skill Pill Navigation: Updated skill pills so clicking a pill opens its definition file directly.

**Fixes:**

*   Chat File Drag-and-Drop: Fixed dragging and dropping local files, folders, and remote workspace items into chat.
*   Image & Diagram Downloads: Fixed downloading agent-generated images and diagrams from the chat preview modal.
*   Editor Find Shortcuts: Fixed `Alt+Enter` and `Option+Enter` shortcuts in the Find widget and terminal being intercepted during active chats.
*   Startup Connection Reliability: Fixed an issue where premature startup failure screens could appear while loading.
*   External File Reverts: Fixed inline diff reviews staying active and causing save conflicts after reverting files externally.
*   Background Inline Diffs: Fixed files with deletions opening as unsaved tabs when auto-opening edited files is disabled.
*   Auto-Open Edited Files: Fixed newly edited files not opening automatically when the auto-open files setting is enabled.
*   Integration Sign-In Links: Fixed authentication links for extensions and MCP servers failing to open in the system browser.
*   Subscription Selection Recovery: Fixed an issue where refreshing models could get stuck instead of reopening subscription selection.
*   Offline Sign-In Persistence: Fixed an issue where transient offline startups could sign out saved sessions.
*   Follow-Up Message Delivery: Fixed follow-up messages in new workspace conversations queuing instead of sending immediately.
*   Narrow Sidebar Layout: Fixed header controls, greeting text, and the chat input clipping in narrow sidebars.
*   Mention Menu Positioning: Fixed `@` and `/` suggestion menus clipping off-screen in top-docked new-conversation panels.
*   Question Input Drafts: Fixed custom text entered in single-select prompts clearing when switching between options.
*   Voice Permission Timeouts: Fixed voice capture hanging indefinitely when microphone permission prompts remain pending.
*   Voice Shortcut Focus: Fixed the voice dictation shortcut targeting the wrong input when comment boxes or side panes are open.
*   Screen Reader Accessibility: Fixed UI freezes on Markdown dividers and restored native link announcements for inline entities.
*   Addressed other minor user interface issues.

---

Model launch·November 12, 2026

### Gemini 4 Hydrogen

Gemini 4 Hydrogen brings fast, dependable coding and agentic execution across four reasoning effort levels, alongside Orchestrator for dynamic multi-model planning and execution with Gemini 4 Carbon.

[ Read on the Antigravity blog](/blog/gemini-4-hydrogen-in-google-antigravity)

---

Model launch·November 10, 2026

### Gemini 4 Carbon

Gemini 4 Carbon is our strongest model for long-horizon software engineering, knowledge work, scientific discovery, and cybersecurity.

[ Read on the Antigravity blog](/blog/gemini-4-carbon-in-google-antigravity)

---

### [v1.12.0](/docs/ide/extensions/vscode "View Visual Studio Code extension docs")

November 9, 2026

### Background update checks, instant startup, remote sign-in port forwarding, and Windows recovery fixes

Introduces background update checks with instant backend startup, adds automatic port tunneling for remote sign-in and in-conversation search shortcuts, and resolves Windows notification routing and background recovery issues.

**Improvements:**

*   Startup Readiness Budget: Increased the default backend startup readiness timeout from 30 to 60 seconds to improve startup reliability on Windows.
*   Remote Workspace Sign-In: Added automatic port forwarding and authorization code fallback for sign-in across remote development environments.
*   Fast Background Startup: Enabled immediate startup on installed backend binaries without blocking editor activation on release checks.
*   Background Update Checks: Added recurring background release checks and a notification prompt to restart when an update is ready.
*   Conversation Search Shortcuts: Added keyboard shortcuts to search within conversations when the Antigravity chat panel is focused.
*   Screen Reader Navigation: Added visually hidden semantic headings to conversation messages to improve turn-by-turn navigation for screen readers.
*   Enterprise Proxy Authentication: Added support for custom root certificate authorities and proxy configurations during extension sign-in.

**Fixes:**

*   Windows Recovery Handling: Fixed background recovery loops attempting doomed restarts during Windows desktop logoff or system shutdown.
*   Backend Binary Management: Fixed an issue where opening multiple editor windows on shared release channels could cause unintended backend binary downgrades.
*   Recovery Re-Download Prevention: Fixed an issue where transient recovery timeouts could wipe local metadata and trigger unnecessary binary re-downloads.
*   Notification Window Routing: Fixed task completion notifications on Windows focusing the incorrect window across multi-window workspaces.
*   Addressed other minor user interface issues.

---

### [v1.11.0](/docs/ide/extensions/vscode "View Visual Studio Code extension docs")

November 2, 2026

### Clickable terminal context pills, status bar and editor menus, scoped diff review commands, and multi-window sign-in sync

Introduces clickable terminal context pills with snippet previews and dedicated terminal shortcuts, adds quick-access status bar, editor context, and view title menus, disambiguates diff accept and reject commands by scope, and delivers faster Cloud Workstation startup alongside multi-turn diff review, Auto Save, and multi-window authentication fixes.

**Improvements:**

*   Improved **Antigravity: Add Terminal Selection or Output to Chat** (`antigravity.insertTerminalSnippet`, `Ctrl+L` or `Ctrl+Alt+L` on Windows and Linux when text is selected, `Ctrl+Alt+L` when no text is selected, and `Cmd+L` on macOS) with a dedicated bottom terminal context-menu group, clickable `<terminal>: <snippet preview>` composer pills that focus the originating terminal on click, fallback `terminal:<name>` pills on fresh terminals, and lossless clipboard preservation when `terminal.integrated.copyOnSelection` is enabled.
*   Added three quick-access command surfaces in VS Code: a grouped status bar menu (**Antigravity: Show Menu**, `antigravity.statusMenu`) for Chat, Review, Settings, Help, and Account actions, an **Antigravity** editor right-click submenu with selection, comment, inline diff, and panel focus commands, and **New Conversation** (`+`), **Provide Feedback**, and **More Actions...** (`...`) actions in the Antigravity view title bar.
*   Updated diff review commands in the Command Palette and **Antigravity** editor context submenu to clearly distinguish target scope across **Accept Focused Change** / **Reject Focused Change** (`antigravity.inlineDiff.acceptFocusedHunk` / `antigravity.inlineDiff.rejectFocusedHunk`, `Alt+Enter` / `Alt+Shift+Enter` on Windows and Linux or `Option+Enter` / `Option+Shift+Enter` on macOS), **Accept Changes in Current File** / **Reject Changes in Current File** (`antigravity.inlineDiff.acceptAll` / `antigravity.inlineDiff.rejectAll`), and **Accept Changes in All Files** / **Reject Changes in All Files** (`antigravity.acceptAllChanges` / `antigravity.rejectAllChanges`), hiding commands that do not apply to the current editor state.
*   Improved startup in Cloud Shell and Cloud Workstations by using the pre-installed `/usr/bin/agy` binary directly when present, avoiding redundant binary downloads into `$HOME` and enabling startup in restricted-VPC workstations without internet egress.
*   Updated onboarding billing and license selection copy to present **Subscription** ("Use Antigravity through your Gemini subscription.") and **Choose a Subscription** alongside updated pay-as-you-go billing descriptions.

**Fixes:**

*   Fixed multi-turn diff review tracking when follow-up prompts are queued while an agent turn is still editing files so Non-Cumulative mode (`antigravity.autoAcceptOnChat: true`) automatically accepts earlier-turn background files and shows only the latest turn's diff on re-edited files, while Cumulative mode (`antigravity.autoAcceptOnChat: false`) keeps all modified files open in **Changes Overview** and merges same-file edits against the initial baseline.
*   Fixed false `"The content of the file is newer"` save conflicts and dirty editor tab indicators when staging inline diff reviews with Auto Save (`files.autoSave: afterDelay`) or manual Save (`Ctrl+S` / `Cmd+S`), and preserved background inline diff reviews across closed tabs and preview-tab navigation.
*   Fixed inline diff reviews on new files and pure-addition edits with `files.autoSave: off` stripping trailing newlines or mismatching `CRLF` line endings and leaving the editor tab marked unsaved.
*   Fixed side-by-side diff reviews (`antigravity.enableInlineDiff: false`) and the **Files With Changes** overview bar displaying `+0 -0` on in-place line replacements instead of actual line-level insertion and deletion counts.
*   Fixed signing in, signing out, or switching Google Accounts in one VS Code window leaving other open VS Code windows showing stale account state in the sidebar chat, **Account** settings tab, and status bar until reload.
*   Fixed **Antigravity: Sign In** appearing instead of **Antigravity: Sign Out** in the Command Palette and view title menu when running with older backend CLI builds (`<= 1.4.7`), and suppressed premature sign-in or sign-out menu items until authentication status is initialized.
*   Fixed startup failures on Windows when an OS-allocated ephemeral port collides with a Hyper-V, WSL2, or system reserved port range (`WSAEACCES`) by automatically retrying once on a fresh ephemeral port without showing a false-positive crash error.
*   Fixed **Provide Feedback** and **Give Feedback** entry points appearing in the Command Palette, view title bar, status menu, and Settings for Gemini Enterprise accounts where consumer feedback submission is disabled.

---

## Antigravity SDK

### [v0.1.24](/download#antigravity-sdk "View release 0.1.24")

Latest

November 16, 2026

### Default model gemini-4-hydrogen, LiteRT vision and prefix caching, and cancellation cleanup.

Antigravity SDK v0.1.24 updates the default model to gemini-4-hydrogen and maps ThinkingLevel.EXTRA\_HIGH to xhigh, expands LiteRTAgentConfig with on-device vision support, multi-turn KV prefix caching, and thought-channel streaming, and strengthens runtime reliability with deterministic subprocess and transport cleanup on cancellation, structured LocalOpenAIConnection error and usage reporting, and multi-turn state isolation.

**Improvements:**

*   **Default Model (`gemini-4-hydrogen`) & `ThinkingLevel.EXTRA_HIGH` Mapping**: Updated the SDK default model (`DEFAULT_MODEL`) from `"gemini-3.8-flash"` to `"gemini-4-hydrogen"` and mapped `ThinkingLevel.EXTRA_HIGH` to `"xhigh"` across Gemini API, Vertex AI, and Interactions API surfaces (normalizing per-request `"extra_high"` overrides in `localharness`). Override the default anytime via `model` or `ModelTarget` on `LocalAgentConfig`.<pre><code>from google.antigravity import (
*   **On-Device Vision Support (`LiteRTAgentConfig`)**: Added automatic vision capability and hardware backend detection (`"gpu"` / `"cpu"`) via `litert_lm.ModelInfo` (with optional `vision_backend` override) and OpenAI-to-LiteRT multimodal image translation (`from_file`, `Image`) for vision-capable `.litertlm` checkpoints such as Gemma 4 26B (requires `litert-lm >= 0.19.1`).<pre><code>from google.antigravity import Agent, LiteRTAgentConfig, from\_file
*   **LiteRT Multi-Turn Prefix Caching**: Reuses the active `LiteRT-LM` conversation KV cache across sequential loopback turns when message prefixes and tool schemas match, prefilling only newly added prompts and tool responses.
*   **`LocalOpenAIConnection` Usage, Latency, and Retry Metadata**: Populates token usage (`Usage`) and latency metadata on streaming SSE chunks for OpenAI Chat Completions and Responses APIs, and parses HTTP `Retry-After` headers to support automatic retries on transient 429 and 5xx responses.
*   **Tool Media Return Values (`struct_converter`)**: Added support for returning SDK media primitives (`Image`, `Audio`, `Video`, `Document`) and Pydantic models directly from custom tools, serializing them as `Content` protos while summarizing inline binary media cleanly in JSON step content.
*   **Callable Tool Wrapping (`ToolRunner`)**: Preserved underlying function names, docstrings, and deferred stringified type hints (`from __future__ import annotations`) when wrapping `functools.partial` callables and callable class instances as tools.

**Fixes:**

*   **Reliable Subprocess and Transport Cleanup on Cancellation**: Session startup, cancellation via `asyncio.CancelledError`, and disconnection now reliably terminate and reap local runtime subprocesses and close stdio pipes and WebSocket or loopback transports without blocking on non-UTF-8 `stderr` or child file descriptors. Non-zero runtime exits during teardown now surface `AntigravityExecutionError` directly (resolving GitHub issue #279).<pre><code>import asyncio
*   **LiteRT Thought Channel Streaming**: Resolved an issue where model thought tokens were omitted from LiteRT responses by emitting the thought channel as `reasoning` and `reasoning_content` fields in streaming SSE deltas and synchronous payloads (GitHub issue #267).
*   **`LocalOpenAIConnection` Error Classification**: Non-200 HTTP responses now surface as `AntigravityConnectionError` (consistent with Gemini local connections) rather than generic execution errors, marking transient 429 and 5xx errors as retryable.
*   **`ToolCall.canonical_path` Path Traversal Normalization**: Wire path normalization now resolves `.` and `..` segments for `file://` URIs and plain paths so traversal paths cannot bypass prefix-based workspace checks in user hooks.
*   **Conversation Compaction Tracking**: `Conversation.compaction_indices` now records only root-level (`depth == 0`) `StepType.COMPACTION` steps once they reach `StepStatus.DONE`, ignoring in-progress `ACTIVE` updates and subagent compactions (`depth > 0`).
*   **Multi-Turn `ChatResponse` & `Conversation` State Isolation**: Isolated per-turn response state by snapshotting `structured_output()`, `usage_metadata`, and `stop_reason` on turn completion, scoping `Conversation.get_last_structured_output()` to root (`depth == 0`) steps of the current turn, re-raising stream errors on repeat `structured_output()` calls, and draining any active unconsumed `ChatResponse` before starting a new turn.
*   **Documentation & Examples**: Fixed the `types.AntigravityCancelledError` import in the cancellation guide, updated prioritized inference documentation to pass `GeminiAPIEndpoint` via `ModelTarget`, clarified default tool permissions (`confirm_run_command` gating `run_command`) in `README.md`, and updated Gemini documentation URLs to `aistudio.google.com`.

---

### [v0.1.23](/download#antigravity-sdk "View release 0.1.23")

October 26, 2026

### Programmatic workflow tool calls, multi-turn workflow agents, LiteRT conversation caching, and custom system instruction titles

Google Antigravity Python SDK v0.1.23 expands dynamic workflow orchestration with programmatic tool execution, reusable multi-turn workflow agents, and structured workflow input arguments, while adding multi-turn conversation caching for local LiteRT models and custom section titles for replacement system instructions. This release also improves OpenAPI/JSON Schema metadata preservation, deterministic tool path normalization, media home-directory expansion, and workflow JSON-RPC stream resilience.

**Improvements:**

*   **Programmatic Tool Execution, Multi-Turn Agents & Workflow Args (`beta.workflows`)**: Execute built-in and custom tools programmatically via `beta.workflows.call_tool`, run stateful multi-turn workflow agents with `WorkflowAgent` (`beta.workflows.agent`), and pass structured runtime inputs via `beta.workflows.args` and `agent.beta.run_workflow(..., args=...)`.
*   **Multi-Turn Conversation Caching (`LiteRTAgentConfig`)**: Enable multi-turn conversation caching and KV cache reuse in `LiteRTAgentConfig`'s local loopback server to reduce latency and resource overhead across consecutive model turns and tool calls.
*   **Custom System Instruction Section Titles (`CustomSystemInstructions`)**: Configure an optional `title` on `CustomSystemInstructions` to render custom prompt instructions under dedicated `<title>` XML tags rather than the generic `<System>` section.
*   **Tool Schemas**: Preserved literal metadata fields (`title`, `description`, `summary`, `format`, `pattern`) without altering type-like strings and added `read_only` (`readOnly`) and `write_only` (`writeOnly`) OpenAPI/JSON Schema keyword mappings.
*   **Tool Execution & Argument Normalization**: Stripped injected `ToolContext` parameters from public callable annotations in `ToolRunner`, cached callable signatures in `_coerce_args`, and normalized wire tool path arguments and `canonical_path` in a single deterministic pass.
*   **Tool Responses**: Serialized custom tool JSON responses without ASCII escaping (`ensure_ascii=False`) so non-ASCII UTF-8 text is delivered to the model unescaped.
*   **Media Loaders & MIME Validation**: Expanded user home directory (`~`) prefixes in `from_file` media loaders and normalized MIME type strings via case-insensitive, whitespace-trimmed validation.

**Fixes:**

*   **Workflow Execution & Validation**: Prevented `stderr` output from corrupting workflow JSON-RPC streams, rejected `print()` calls during `@beta.workflows.define` AST validation while preserving trailing expression nodes, generalized temporary workflow script materialization fallback across read-only workspace mounts, and fixed `ToolExecutionError` argument ordering in `Agent.run_workflow`.

---

### [v0.1.22](/download#antigravity-sdk "View release 0.1.22")

October 12, 2026

### Dynamic workflow orchestration, in-memory skill definitions, and configurable per-step output token limits

Google Antigravity Python SDK v0.1.22 introduces beta support for dynamic workflow orchestration, in-memory skill definitions, and configurable per-step output token limits for extended model decodes. This release also standardizes subagent invocation naming on `BuiltinTools.INVOKE_SUBAGENT` and provides fine-grained controls over MCP tool payload limits and eager tool registration.

**Improvements:**

*   **Dynamic Workflow Orchestration (`beta.workflows`)**: Author and execute multi-step agent workflows with typed workflow primitives (`phase`, `log`, `agent`, `parallel`, `pipeline`), the `@beta.workflows.define` decorator, and `agent.beta.run_workflow()`.
*   **In-Memory Skills (`InlineSkill`)**: Define and register in-memory skills directly on agent configurations using `InlineSkill`, eliminating the requirement for disk-based skill files.
*   **Configurable Output Token Limits (`GeminiModelOptions`)**: Configure per-step output generation limits via `max_output_tokens` in `GeminiModelOptions` to support long decodes exceeding 64k tokens.
*   **Canonical Subagent Tool Naming (`BuiltinTools.INVOKE_SUBAGENT`)**: Standardize subagent invocation around `BuiltinTools.INVOKE_SUBAGENT`, deprecating `BuiltinTools.START_SUBAGENT` while retaining automatic coercion and dictionary lookup compatibility.
*   **Configurable MCP Output Byte Limits (`CapabilitiesConfig`)**: Configure byte thresholds for Model Context Protocol (MCP) tool responses via `mcp_max_output_bytes` on `CapabilitiesConfig` to handle large payloads without truncation.
*   **Eager MCP Tool Loading (`force_all_tools_eager`)**: Opt out of lazy tool-search loading to force all tools from an MCP server into the model's eager tool list.
*   **Dynamic Workflows**: Added the `google.antigravity.beta.workflows` module with orchestration primitives (`phase`, `log`, `agent`, `parallel`, `pipeline`), `@beta.workflows.define` decorator, AST script extraction, and the `agent.beta.run_workflow` entry point.
*   **In-Memory Skills**: Exposed `InlineSkill` at the root package level and added the `inline_skills` parameter across `AgentConfig`, `LocalAgentConfig`, `LiteRTAgentConfig`, and `LocalOpenAIAgentConfig`. Passing both `skills_paths` and `inline_skills` simultaneously is validated and rejected.
*   **Subagent Model Configuration**: Added support for assigning dedicated model configurations to individual subagents via `SubagentConfig(model=...)`, enabling multi-tier or multi-provider agent swarms.
*   **SandboxStatus Type Export**: Added `SandboxStatus` to `google.antigravity` root exports and surfaced `is_sandboxed` across session contexts.
*   **UsageMetadata Reflected Subtraction**: Implemented `__rsub__` on `UsageMetadata` to support reverse subtraction against numeric zero values.
*   **Tool Lifecycle Call IDs**: Propagated `call_id` across tool hooks (`pre_tool_call`, `post_tool_call`) to correlate execution timing and telemetry traces.
*   **Workflow Tool Default**: `BuiltinTools.RUN_WORKFLOW` is now enabled by default across standard tool suites.
*   **Gemini Max Output Tokens**: Added `max_output_tokens` to `GeminiModelOptions`, allowing models to generate responses up to target token lengths.
*   **Subagent Invocation Tool Name**: Replaced `BuiltinTools.START_SUBAGENT` with `BuiltinTools.INVOKE_SUBAGENT` across tool definitions and documentation.
*   **MCP Lazy Loading Opt-Out**: Added `force_all_tools_eager` to MCP server configuration to disable lazy tool search and load all server tools immediately.
*   **MCP Output Byte Limit**: Added `mcp_max_output_bytes` to `CapabilitiesConfig` for customizable tool response payload limits.

**Fixes:**

*   **Skill Lookup Steps**: Server-side skill lookups were misclassified as `StepType.AGENT_ACTION` instead of `StepType.SKILL_LOOKUP` in trajectory parsing.
*   **ToolContext Type Detection**: Import aliases ending in `.ToolContext` (such as `import foo as ToolContext`) were incorrectly matched as tool context injections.

---

## Antigravity IDE

### [v2.8.0](/releases?tab=ide&version=2.8.0 "View release 2.8.0")

Latest

November 19, 2026

### Background update checks, instant startup, remote sign-in port forwarding, and Windows recovery fixes

This release adds recurring background update checks with instant backend startup, automatic port forwarding for remote sign-in, keyboard shortcuts to search within conversations, and custom certificate and proxy support during sign-in. It also fixes Windows logoff recovery loops, multi-window task notification routing, and unintended backend binary downgrades or re-downloads.

**Improvements:**

*   Increased the default backend startup readiness timeout from 30 to 60 seconds to improve startup reliability on Windows.
*   Added automatic port forwarding and authorization code fallback for sign-in across remote development environments.
*   Enabled immediate startup on installed backend binaries without blocking editor activation on release checks.
*   Added recurring background release checks and a notification prompt to restart when an update is ready.
*   Added keyboard shortcuts to search within conversations when the Agent panel is focused.
*   Added visually hidden semantic headings to conversation messages to improve turn-by-turn navigation for screen readers.
*   Added support for custom root certificate authorities and proxy configurations during sign-in.

**Fixes:**

*   Fixed background recovery loops attempting doomed restarts during Windows desktop logoff or system shutdown.
*   Fixed an issue where opening multiple editor windows on shared release channels could cause unintended backend binary downgrades.
*   Fixed an issue where transient recovery timeouts could wipe local metadata and trigger unnecessary binary re-downloads.
*   Fixed task completion notifications on Windows focusing the incorrect window across multi-window workspaces.
*   Addressed other minor user interface issues.

---

Model launch·November 18, 2026

### Gemini 4 Neon

Gemini 4 Neon is now available on Google AI Ultra, Google AI Pro, and Gemini Enterprise, and it's the default model if you haven't chosen one, with four thinking levels and Orchestrator (Neon) for planning with Gemini 4 Neon and implementing with Gemini 4 Hydrogen.

[ Read on the Antigravity blog](/blog/gemini-4-neon-in-google-antigravity)

---

Model launch·November 12, 2026

### Gemini 4 Hydrogen

Gemini 4 Hydrogen brings fast, dependable coding and agentic execution across four reasoning effort levels, alongside Orchestrator for dynamic multi-model planning and execution with Gemini 4 Carbon.

[ Read on the Antigravity blog](/blog/gemini-4-hydrogen-in-google-antigravity)

---

### [v2.7.0](/releases?tab=ide&version=2.7.0 "View release 2.7.0")

November 12, 2026

### Clickable terminal context pills, quick-access menus, clearer diff review commands, and multi-window sign-in sync

Terminal selections now become clickable context pills in the Agent panel, new menus put Antigravity actions one click away, and diff review commands now say which changes they apply to. This release also fixes several diff review, Auto Save, and sign-in issues.

**Improvements:**

*   Added clickable terminal context pills: send a terminal selection or output to the chat (`Ctrl+L` on Windows and Linux, `Cmd+L` on macOS), see a snippet preview in the composer, and click the pill to jump back to the terminal it came from.
*   Added quick-access menus for Antigravity actions in the status bar, in the editor right-click menu, and in the Agent panel title bar (**New Conversation**, **Provide Feedback**, and **More Actions...**).
*   Renamed diff review commands to show what they apply to (**Focused Change**, **Current File**, or **All Files**) and hid commands that don't apply to the current editor.

**Fixes:**

*   Fixed diff review tracking when you queue a follow-up prompt while the agent is still editing files.
*   Fixed false "The content of the file is newer" save conflicts and stuck unsaved tab indicators when reviewing inline diffs with Auto Save or manual save.
*   Fixed inline diff reviews on new files stripping trailing newlines or changing `CRLF` line endings.
*   Fixed side-by-side diff reviews and the **Files With Changes** bar showing `+0 -0` for replaced lines.
*   Fixed signing in, signing out, or switching accounts in one window leaving other windows showing the old account until reload.
*   Fixed startup failures on Windows when the chosen port fell in a Hyper-V, WSL2, or system-reserved port range.

---

Model launch·November 10, 2026

### Gemini 4 Carbon

Gemini 4 Carbon is our strongest model for long-horizon software engineering, knowledge work, scientific discovery, and cybersecurity.

[ Read on the Antigravity blog](/blog/gemini-4-carbon-in-google-antigravity)

---

### [v2.6.0](/releases?tab=ide&version=2.6.0 "View release 2.6.0")

October 26, 2026

### Gemini 4 Argon, Refreshed Agent Interface, and Inline Diff Shortcuts

Gemini 4 Argon is now available in the IDE, alongside a refreshed agent interface and architecture, keyboard shortcuts for inline diffs, inline editor comments, and faster multi-window startup.

**Improvements:**

*   Enabled Gemini 4 Argon in Antigravity IDE for eligible tiers, bringing Google's next-generation reasoning model directly into your development workflow.
*   Updated the agent interface and architecture powered by the built-in Antigravity extension, delivering faster startup, automatic background updates, and seamless feature parity.
*   Added keyboard shortcuts (`Alt+Enter` or `Option+Enter` to accept, `Alt+Shift+Enter` or `Option+Shift+Enter` to reject) to accept or reject focused inline diff changes.
*   Added inline code comments directly from the editor (`Ctrl+Alt+M` / `Cmd+Alt+M`) to queue feedback for your next prompt.
*   Added drag-and-drop support for files or screenshots directly onto the Agent panel.
*   Improved multi-window startup performance and reduced background network traffic.

**Fixes:**

*   Fixed file drops onto the chat panel failing or getting dropped on macOS and Linux.
*   Restored open conversations automatically by reconnecting if the background service is interrupted.

---

Model launch·October 13, 2026

### Gemini 4 Argon

Gemini 4 Argon is built for the most complex software engineering and knowledge work.

[ Read on the Antigravity blog](/blog/gemini-4-argon-in-google-antigravity)

---
