> ## Documentation Index
> Fetch the complete documentation index at: https://code.claude.com/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Claude Code changelog

> Release notes for Claude Code, including new features, improvements, and bug fixes by version.

This page is generated from the [CHANGELOG.md on GitHub](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md). Longer releases are grouped by type of change, with long lists of improvements and bug fixes collapsed.

Run `claude --version` to check your installed version.

**2.1.333**

November 30, 2026

**Added**

* Added REVIEW\.md support to `/code-review`: local reviews now follow the root REVIEW\.md on your repository's default branch
* Added the ability for Claude to stop one running agent of a workflow while the others continue
* Gateway: Added `error.details.error_code: spend_limit_reached` to the 429 for a user's reached spend limit
* Added `CLAUDE_CODE_DISABLE_POWERSHELL_PARSER_OVERLAP=1` to stop a slow PowerShell parser before its retry starts, so the two don't run together
* Added a notice when a held message from another session expires unanswered
* Self-hosted runner: Added a one-time notice to a subagent resumed by a new Claude Code process, on any runner, that earlier unpushed file changes may be gone
* Added a `Runs` list to `claude plugin validate` for the commands and servers that a plugin's or marketplace's own files name
* Added a Built-in tab to `/plugin` that lists built-in plugins by group with plain names, and shows the ones your organization's settings lock on or off
* Added the ability for any mod to send its own records to your OpenTelemetry collector, as `claude_code.plugin_event`
* Added the names a mod registers to `claude plugin validate --json`, with a mark on calls that may register other names
* Added `consent` to `$.prompt.submit` and `next.origin.isByPerson` for mods: a prompt sent in answer to your press, typed command or answer counts as a turn you started
* Added `wait: false` to `$.prompt.submit` for mods: the prompt enters the running turn at its next step instead of waiting for the turn to end
* Added `CommandRow` so mods can draw a command's slash menu label
* Added `session.end` for mods when Claude Code restarts itself (as on /tui) and, with the new reason `unload`, when the mod's plugin is turned off or uninstalled
* Added `lasts: "transcript"` to `$.state.set`, so a mod's value comes back on resume and fork, follows a rewind and survives compaction
* Added drawing for the rows a mod names: the terminal raises `ui.render` at the row's name and shows one dim line of its text where no mod draws it
* Added `name` and `data` to the rows a mod appends with `$.session.append`, read back with `$.session.messages({ name })`; a named row may have no content
* Added `$.ui.render` so a mod can draw a component that other mods wrap, restyle or replace
* Added `terminal` and `sandbox` options to `$.process` for mods
* Added `$.http.stream` for mods to read a response body as it arrives, `{ base64 }` request bodies on `$.http.fetch`, and `timeoutMs` (up to ten minutes) and `redirect: "manual"` on `$.http.fetch`
* Added `dispose()` to what a mod's `$.command.register`, `$.tool.register` and `$.agent.register` calls return
* Added reading another saved session of the project with `$.session.messages({ id })`, for mods in terminal sessions
* Added `$.session.messages({ id })` for mods to read the running session's rows since its last compaction, each with a handle
* Added an `Ask` render site so a mod can explain a tool's permission prompt by drawing above it, and `tool_use_id` in the `AskUserQuestion` render props
* Added `$.session.load` for mods to resume, clear, branch or rewind the conversation between turns
* Added a `session.load` event for `/resume`, `/clear`, `/branch` and `/rewind` that a mod can veto; hooks on `*` or `session.*` now hear it
* Added a `session.state` event for mods (busy, waiting, idle), with `state` on `$.session.info()`; existing `*` and `session.*` hooks start hearing it
* Added punctuation characters such as "/" or "?" as a mod Button's hotkey
* Added the `ui.key` mod event: in the terminal, a hook that names it can pass on or take a key pressed at the prompt, in a pane or above the prompt, or swap it for an editing or moving action
* Added compare-and-set for files in mods: `$.fs.stat` returns a `version`, and `$.fs.write` and `$.fs.remove` accept `ifVersion`
* Added `$.fs.remove`, `$.fs.rename`, `$.fs.copy` and byte writes on `$.fs.write` for mods
* Added compare-and-set to a mod's `$.store`: read a key with its version, then `set` or `delete` with `ifVersion` to act only while the key stands at that version
* Added traits for tools a mod registers with `$.tool.register`: read-only, concurrency-safe, destructive, runs code, a search hint, a when-to-use line and a display title
* Added `content` and `isEnd` to a mod's `tool.run` answer, to give Claude text and image blocks for a tool call and to end the turn after it
* Added a `Placeholder` render site so a mod can set the empty prompt's dim example line, and an "Example prompts" switch in `/plugin` to turn the "Try …" examples off
* Added `promptCache` to a mod's `$.session.usage()` and `session.measure`: whether the prompt cache is warm, when it expires and why it last missed
* Added `$.model.stream` for mods: a model completion read piece by piece as it is written
* Added `schema` and `thinking` to a mod's `$.model.complete` call, for JSON replies and extended thinking; results now name the model that answered
* Added `$.session.waitUntil` for mods, so `claude -p` and SDK runs wait up to 30 seconds at exit for work a mod registers
* Added `pluginId`, and `isOfficial` where it applies, to `next.origin` on a mod's own `$` calls; mod tests that compare that origin exactly need the new fields
* Added read-only `$.state` values for mods under `plugin: "engine"`: the permission mode and rules, MCP servers and terminal focus
* Added a read-only `$.state` value for mods under `plugin: "engine"`: the loaded plugins
* Added `place`, `key` and `priority` options to `$.ui.toast`, so a mod can keep, replace and remove one line on the notification bar
* Added `wait` to `$.ui.open` for mods: the call resolves when the pane closes, with the `value` passed to `$.ui.close`
* Added streaming methods to the nouns mods provide: write one as `async function*`; a second parameter with no default is handed `{ signal }`
* Added `agentId` and `tool_use_id` to `next.origin` on a mod noun's events, so a hook can tell which subagent or tool call asked
* Added a `Used by` row to `/plugin`, listing the mods that call a noun a mod provides
* \[VSCode] Added the `claudeCode.newLook` setting to try a new look for the panel; it applies after a reload
* \[VSCode] Added a note in the conversation when a fallback model answers
* \[VSCode] Added a note to the diff tab and the permission prompt when Claude writes over a file that the editor can't show
* \[VSCode] Added a notice when an MCP server asks for input that the panel cannot show, which was declined silently
* \[VSCode] Added Deny, Deliver and Always deliver buttons for held messages from other sessions
* \[VSCode] Added a Sign in link to the error shown when the Claude apps gateway no longer accepts your session

**Changed**

* Changed SDK sessions to end background commands, monitors and wakeups once the host is gone and no subagent runs; `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` opts out; stream-json adds `keep_alive` lines
* Changed `--allowedTools` and `--tools` to stop the launch on some lists given as several values; put the list in one value, such as `--allowedTools "Read,Edit,Write"`
* Changed compaction so that uploaded files, downloads and saved tool results are no longer re-attached afterwards; Claude can read them again when it needs them
* Changed Code Mode to be available in sessions that have OpenTelemetry tracing on; each tool call that its code makes now gets its own spans
* Changed `/team-onboarding` on Team and Enterprise plans to offer team sharing only in a session on your claude.ai login
* Changed the You should know plugin: a topic from an earlier session can come up again in different words, though exact repeats are still dropped
* Self-hosted runner: Changed a `SessionEnd` hook that passes its time limit on some Linux hosts to also end background programs it started; finish in time, or use the post-session hook
* macOS: Changed Claude's `find` and `grep`, and Grep and Glob in the desktop app's Code tab, to skip `~/Library/Containers` and `~/Library/Group Containers` when searching from above them
* Changed `claude mcp add-from-claude-desktop` on WSL to skip and name servers with values that look like Windows paths or use unset variables, and to say which config file it imports from
* Changed the terminal progress bar, now following the tab's busy status, `/radio`, spinner tips and the tab title's busy mark into built-in plugins you can turn off in `/plugin`
* Changed `/stickers`, `/radio`, shipped spinner tips and words, example prompts and the tab title's mark to need their built-in plugins running; `spinnerTipsOverride` tips and `spinnerVerbs` still show
* Changed the message for a command whose built-in plugin is off or not running to name the plugin as `/plugin` lists it
* Changed what `/compact` prints to reach `session.append` by door `compaction`; this breaks mods that match `/compact`'s output on door `command`
* Changed `prompt.attachment` hooks so a resume reuses a hook's rewrite or leave-out of an attachment without asking again, unless a new mod hooks it or `$.ui.invalidate('prompt.attachment')` is called
* Changed the spinner and turn-end words into a built-in mod you can turn off in `/plugin`
* Changed the built-in verbs mod to also run in `-p`, the SDK, Desktop and IDE extensions; turning it off now applies to conversations exported from VS Code
* Changed command answers to name only the plugin that wrote them
* \[VSCode] Changed the Cloud session list to keep hiding a newly teleported session for as long as its local copy exists
* \[VSCode] Changed `vscode://anthropic.claude-code/open` links to refuse prompts over 5,000 characters
* \[VSCode] Changed the output log to show Claude Code's debug lines after start-up only at log level Debug

**32 improvements**

* Improved how long Bash commands wait for the Bash edit diff in very large git repositories; after 8 failed tries with no quick success it stops trying there for the session
* Improved the error when macOS refuses to start Claude Code's sandbox with `sandbox_apply: Operation not permitted`: it now names the likely cause, another sandbox
* Improved memory use in terminal sessions, in sessions that load a mod, and in `/usage` on machines with many recent sessions
* Improved showing very long diffs in screen reader mode and with syntax highlighting off, which could freeze for seconds and use a lot of memory
* Windows: Improved the wait before a PowerShell command runs on slow machines, and how fast most command hooks start under Git Bash
* Improved input responsiveness during tool calls in long sessions with many hooks configured
* Windows: Improved the speed of image paste
* Improved background session start-up failures: `daemon.log` now shows the start of the error on macOS and Linux, and a macOS folder refusal points to Privacy & Security
* Improved how fast keys, Esc and Ctrl+C respond on slow disks while a Bash command that writes many files is checked for permission, in auto mode too
* Improved the speed of computing file diffs, most of all for large rewrites
* Improved recovery when the API refuses images for their size and lists them: only those images are removed, and they stay removed on later turns
* Windows: Improved adding and updating git plugin marketplaces: they now retry when another program is using the freshly downloaded files
* Improved Artifact tool asset uploads to accept files of up to 32 MiB, up from 20 MiB
* Improved the Amazon Bedrock "model identifier is invalid" error: when Claude Code can't confirm a region prefix such as `eu.`, it now says so and how to fix it
* Improved `claude plugin validate` to list the names a mod spells at its `$.command.register`, `$.tool.register` and `$.agent.register` calls
* Improved `/diff` to say when its ask button doesn't attach a file
* Improved speed with mods loaded: a hook whose matcher doesn't match no longer slows down the calls, rows and requests it doesn't apply to
* Improved typing speed with mods loaded: a `prompt.edit` or `prompt.autocomplete` hook whose matcher doesn't match no longer slows down the keys it doesn't apply to
* Improved how quickly mods load at start-up and in `claude plugin validate`
* Improved type-check speed for mods with many `tool.call` matchers, in `claude plugin validate` and in editors
* Improved `claude plugin validate`: it now lists mods whose `ui.key` hook may take Enter in the prompt box
* Improved `$.session.authorize()` in mods: a handle for a saved claude.ai sign-in now keeps working after the sign-in refreshes
* Improved `ui.offer`: a mod can now also decline the "Your issue has been closed" notice
* \[VSCode] Improved typing speed in the Slash commands filter when many skills and commands are installed
* \[VSCode] Improved the speed of opening and searching Manage plugins when many plugins are available
* \[VSCode] Improved performance of long conversations while a plugin redraws
* \[VSCode] Improved the speed of copying a long conversation that contains math
* \[VSCode] Improved screen reader support across the panel: permission cards, session lists, attachments, plugins, the agent map, dialogs and menus now have names, headings and announcements
* \[VSCode] Improved opening sessions from the Cloud tab: Remote Control sessions are labelled, a refused open says why, and a failed open links to claude.ai
* \[VSCode] Improved the time to open the first chat where a slow shell profile held up a recent chat: the profile now runs at window start, even if you don't open Claude
* \[VSCode] Improved speed and memory use: a session reopened in a git repository answers sooner, typing and selecting stay smooth with several chats open, and closed diffs are freed
* \[VSCode] Improved memory use when restoring very long sessions with many compactions, which could run the extension host out of memory

**163 bug fixes**

* Fixed `claude -p` on macOS and Linux losing the end of a successful run's piped output when the reader lagged; it now waits up to 30 seconds and warns if any is unread
* Fixed the first prompt, subagents and `-p` waiting up to 10 minutes when `git status` is very slow or stalls; Claude now continues after 30 seconds
* Fixed reading a larger file, large MCP results, `@` mentions and `/context` hanging for 10 minutes or more when the token count request got no answer
* Fixed tool calls to HTTP MCP servers that offer no GET stream hanging for up to 5 minutes after the server or a proxy closed the response stream without an answer
* Fixed memory growing by gigabytes and CPU staying at 100% on Linux while a build or other command creates and removes many files in the repository
* Fixed background sessions failing with a model error after `/background` or a wake, when `--model default` or a blocked `--model sonnet` had resolved to a model the account lacks
* Fixed a turn hanging on a plugin's language server that exits or stays silent while starting: an exit now fails the call at once, and a silent server's call gives up after 60 seconds by default
* Fixed `!` commands in cloud and headless sessions hanging for ten minutes when the command reads standard input
* Fixed an `asyncRewake` hook that keeps exiting quickly with code 2 waking Claude in an endless loop; wakes now stop after 8 in a row (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` changes it)
* Fixed Claude Code exiting with no message in fullscreen mode, and background sessions showing no reason, when `sandbox.failIfUnavailable` is set and the sandbox can't start
* Fixed a stopped reply sometimes running again when a remote session restarted with a background notice queued after the Stop, and Claude not seeing a message you stopped during a restart
* Fixed pull requests opened with `gh api` being left out of the pull request count and session link when the command was multi-line, quoted its path, or used `--input`
* Fixed subagents reporting the main conversation's effort level to hooks and shell commands after a model fallback
* Fixed a subagent's own MCP server getting the tool descriptions of another MCP server with the same name
* Fixed a renewed or newly added mTLS client certificate not reaching model requests when a server answers with an HTTP 400 certificate page; certificate errors now say what to check
* Fixed `/model` and SDK model switches failing at the first "overloaded" answer from the API: the model check now retries for up to 2.5 seconds
* Fixed `CLAUDE_CODE_RESUME_INTERRUPTED_TURN` sending Claude a request that nobody asked for in a session with no stored prompt or reply
* Fixed an `awsAuthRefresh` or `gcpAuthRefresh` login that was stopped at its time limit, on cancel or at exit sometimes being treated as a completed sign-in
* Fixed `/rewind` deleting a file that was missing when an edit of it failed and was later put back
* Fixed a Code tab session going back to a worktree it had been moved out of after a restart
* Fixed SessionEnd hooks of plugins loaded from a zip file failing at exit with "Plugin directory does not exist"
* Fixed a queued message being sent without the interrupted tool's result when pressing Esc while a tool was running
* Fixed plugin marketplace adds and updates failing, removing the marketplace or leaving it incomplete when two sessions download it at once
* Fixed the prompt staying on "Pasting…" and ignoring Enter on WSL and Windows when the clipboard never answered
* Windows: Fixed an idle session using a full CPU core after a folder it watched was deleted
* Windows: Fixed tool calls being refused at the root of some network and virtual drives
* Fixed Claude Desktop's read-only side chats (for example in WSL sessions) ignoring the language setting
* Remote Control: Fixed high CPU use when the event stream kept rejecting fresh credentials, and a Stop from another device applying a second time after a running session reconnected
* Fixed lines going missing from terminal scrollback outside fullscreen mode in long sessions, and above a tall permission prompt on Windows or with reduced motion
* Fixed subagents in Claude Desktop's Code tab being offered task list and wrap-up tools that the app refuses
* Fixed @-mentions in the desktop app's Code tab attaching the wrong file, or none, after Claude changed folder in a command
* Fixed the plan going missing after Rewind in plan mode in the desktop app's Code tab
* Fixed `FileChanged` hooks firing for only one file when several watched files in the same folder did not exist at startup
* Fixed slow typing in the agents view when listed sessions were started with very long prompts
* Fixed high CPU use from file watching: an idle session when files could not be looked at, and `FileChanged` hooks on a folder created after startup or a missing path in a busy folder
* Fixed voice dictation in the agents view redrawing the input line continuously in screen reader mode
* Fixed high CPU use when a `--plugin-dir` mod's folder held many build files that aren't code or JSON
* Fixed memory growing without bound while a hook in `claude -p`, an MCP server or a language server keeps printing large output or notifications without pause
* Fixed agent team inboxes that can't be read or written: messages being lost during a write, and a teammate repeating turns without end
* Fixed `claude mcp add-from-claude-desktop` on WSL finding no servers, or outdated ones, with the packaged Claude Desktop for Windows
* Fixed a workflow script that logs in a tight loop using gigabytes of memory
* Fixed memory growing by gigabytes in long sessions with OpenTelemetry content logging on, most of all while the collector is slow or down
* Fixed memory growth and a freeze at the next turn when a language server republishes diagnostics while the session is idle or running a long command
* Fixed a freeze and high memory use when opening the transcript with Ctrl+O after edits to a file with thousands of IDE diagnostics
* Fixed dictation sometimes not starting, sending the prompt or losing your words when the CLI paused briefly or Space was pressed during transcription
* Fixed tap-mode and auto-submit dictation in `!` mode running your words as a shell command as soon as they were transcribed
* Fixed the model retirement warning being cut off in narrow terminals, and the top of the fullscreen view staying blank after repeated Ctrl+O on tall terminals
* Fixed `claude remote-control` crashing and leaving the computer shown as online when its terminal or output pipe went away while it ran in the background
* Fixed cloud sessions losing their last status and one-line summary after `/compact`
* Fixed rules, skills, commands, agents and output styles with Windows line endings ignoring their header (paths, name) when it held an unquoted colon or glob (anthropics/claude-code#80890)
* Fixed Edit silently dropping the last byte of a UTF-16LE file with an odd byte count: Edit and NotebookEdit now refuse such a file (anthropics/claude-code#105747)
* Fixed the spinner staying on "Running SessionStart hooks…" until the turn ended after a mod's `session.compact` hook replaced an auto-compaction (anthropics/claude-code#106462)
* Fixed a teammate's view going blank while it ran a long command or MCP call
* Fixed deleted tasks coming back when many linked tasks were deleted at once
* Fixed a remote MCP tool running twice when you move a session to the background while a background subagent waits for its task, on servers without custom headers
* Fixed the desktop app and other SDK hosts not being told when some "Always allow" rules could not be saved to their settings file
* Fixed macOS asking to find devices on local networks when a Claude Desktop session on Google Cloud's Agent Platform has no credentials; a server named in `GCE_METADATA_HOST` is still used
* Fixed Claude reporting that a read-only MCP tool returned nothing when its call was skipped after a late permission answer in cloud sessions
* Fixed high memory use when several very large images were read at the same time
* Fixed most prompts typed while Claude was working being lost from history when Claude Code exited before sending them
* Fixed messaging a running workflow agent starting a second copy of it outside the workflow
* Windows: Fixed `/desktop` and `claude --desktop` sometimes starting Claude Desktop without showing its window
* Fixed SendMessage misleading Claude about agent teams: a busy teammate or lead reads a message when its turn ends, and a lead with no teammate needs it sent to `main`
* Fixed some cloud sessions being listed as offline Remote Control sessions when messaging between sessions
* Fixed some messages sent to a cloud or Remote Control session failing during a short service pause: Claude Code now waits up to a minute and tries again
* Fixed streamed responses ending in a decompression error behind some proxies
* Fixed a crash on Windows on machines running some security software
* Fixed requests on Google Cloud's Agent Platform hanging when a Google Cloud credential's executable is missing or is killed
* Fixed Claude asking more questions, like which design system to use, after you answered questions for a new artifact
* Fixed cloud sessions warning that a plugin marketplace couldn't be fetched when no plugin you have enabled from it is missing
* Fixed a freeze when Grep matched many files while Read deny rules were set
* Fixed a freeze when a gateway's 400 error about an image or PDF quoted the whole request back
* Fixed the desktop app's Code tab looking idle after `/goal` in local, SSH and WSL sessions
* Fixed Claude Desktop's Code tab showing no notice until a reload when a background command or agent finished while Claude was idle
* Fixed git summaries naming a flag value or punctuation as the merged branch, and reporting a pull request as merged or closed when it already was
* Fixed background requests such as prompt suggestions, `/btw` and `/recap` sometimes consulting the advisor on Opus 4.8, Sonnet 5.5 and later models
* Fixed cloud Cowork sessions reporting a saved file when Write, Edit or NotebookEdit named a connected folder by its mount path
* Fixed Bash edit diffs on Linux missing changes in a folder that a command removed and re-created
* Fixed `/autofix-pr` messages that said to stop a cloud session: they now say to archive it, and Esc while one starts says it may have started anyway
* Fixed the terminal freezing on Linux when a command removed, moved or created many folders in a large git repository
* Fixed a doubled pause after sandboxed commands on Linux in large git repositories
* Fixed `/reload-plugins`, `plugin marketplace add` and most background updates installing only one of a plugin's optional dependencies in the first session on a new machine
* Fixed a plugin skill name running a different skill from one session to the next when two skill folders get the same name, and added a `/plugin` warning that names the folders
* Fixed tool descriptions sent to the model (like Bash's auto mode wording) staying stale after a mode or settings change; they now refresh when the main conversation compacts and on `/clear`
* Fixed high memory use in Code Mode when its code made many calls with large MCP results or command output, while it ran and after it ended
* Fixed internal text showing in apps after a restart with several background commands, after a failed turn, and when a skill starts over Remote Control
* Fixed Bedrock sessions signed in with `aws login` running `awsAuthRefresh` again or reporting an expired session after a token refresh
* Self-hosted runner: Fixed `git fetch` and `git push` in a long-running process failing after a session token refresh; a wrapper must expose the token file's folder, not a copy or single-file mount
* Fixed a bare `@` hiding file suggestions after `/code-review` or another named subagent had run; type a first letter to complete a subagent's name
* Fixed ctrl+r history search missing text with decomposed accents, kana or Hangul, such as macOS file names
* Fixed a crash in fullscreen mode when many long tool results collapsed at once, such as after turning verbose output off
* Fixed ctrl+x tab switching to a hidden panel instead of focusing the one on screen when several panels are open
* Fixed `claude remote-control` showing nothing in its terminal when a session holds, releases or drops a message from another session or a script
* Fixed an SDK host's settings save overwriting a fresh edit of the same settings file when the host's own ConfigChange hook allowed that edit
* Fixed high CPU use in idle sessions when a settings file links into a very large, busy folder, such as `/nix/store` under Nix or home-manager
* Fixed a shell stuck in your start-up files staying behind on macOS and Linux after Claude Code exited, often on a full CPU core
* Fixed idle background sessions woken by a finished task never being retired, which left their processes running for days
* Fixed `claude remote-control` writing its whole status block every second to a log file or the systemd journal when nothing had changed
* Fixed a crash or freeze when a mod drew a `Code` block in a row beside long text or another `Code` block
* Fixed flashes when a mod draws and answers in time (100 ms; 16 ms for prompt text): blank rows, spinner or turn summary, a finished tool row shown as running, and prompt text shown without its colors
* Fixed a `$BROWSER` that stays in the foreground being closed after ten minutes or when Claude Code exits
* Fixed a mod's `CodeBlock` drawing being lost to scrollback, or a sent prompt staying hidden, when a reply has more blocks after the code fence
* Fixed `cwd` on a mod's `$.agent.spawn` being ignored: the subagent now runs in that folder, or the spawn is refused with a reason
* \[VSCode] Fixed "Resolve in Terminal": for screen reader users it opens Claude Code in screen reader mode with the keyboard in the terminal, and open notifications no longer cover its choices
* \[VSCode] Fixed "Sign in again" opening the sign-in screen while the logout was still running, which could remove a new sign-in
* \[VSCode] Fixed an agent's transcript showing nothing when its file is gone, and losing tool calls and results when the agent made several calls in one reply
* \[VSCode] Fixed the panel staying unstyled after the editor was closed while the panel was first loading
* \[VSCode] Fixed a click beside a dialog dropping typed text, Escape in a diff dialog's Find box or menu closing it all, and paste, or undo before typing, changing the message draft behind most dialogs
* \[VSCode] Fixed "rule not found" when removing a hand-written permission rule such as `Bash(*)`
* \[VSCode] Fixed the MCP servers dialog missing claude.ai connectors when opened right as Claude starts, and taking the keyboard from the editor after a slow load
* \[VSCode] Fixed command rows giving no sign when you, a hook or a plugin changed the call before it ran
* \[VSCode] Fixed Account & Usage showing "Anthropic Console" for an auth token
* \[VSCode] Fixed the plan card asking "Accept this plan?" when Claude wrote no plan
* \[VSCode] Fixed bookmarks being lost when you rewind or fork a session
* \[VSCode] Fixed `@terminal` mentions of a background terminal sending no output in remote windows
* \[VSCode] Fixed the browser banner saying "Browser connected" after turning on Claude in Chrome with no browser open
* \[VSCode] Fixed the conversation moving or stopping short of its end, behind the message box or a permission prompt, after zooming, opening a menu, answering No or opening folded tool calls
* \[VSCode] Fixed a feedback report being lost when sending fails, and the sandbox pattern being cleared when saving fails
* \[VSCode] Fixed the sign-in screen's start error blinking, showing twice and staying after the sign-in, and made its errors announced to screen readers
* \[VSCode] Fixed `/focus` answering that it isn't available, and the slash command list showing an internal command and ranking `/usage-credits` before `/usage`
* \[VSCode] Fixed the diff tab of a pending edit staying as an error page after reloading the window
* \[VSCode] Fixed tool calls with a wrong-typed input showing "Something went wrong" in place of a failed row, and crashing the panel from an agent's card
* \[VSCode] Fixed plugin panes and pop-ups: status lines changing places at each update, a new pane opening behind one whose pressed control went away, and tall pop-ups opening past their title
* \[VSCode] Fixed the message box: the microphone button ignoring Enter and Space, a command's argument hint going away after Tab, and empty files being left out without a notice
* \[VSCode] Fixed the Orca screen reader on Linux staying silent for replies and errors longer than 1,000 characters
* \[VSCode] Fixed the agent map: cards showing an earlier run's report as a stop reason, raw JSON or a raw tag, and rows reordering while open; added Claude Code's notes on a sub-agent's report
* \[VSCode] Fixed a cloud session opened in VS Code repeating earlier API errors to Claude as its own replies
* \[VSCode] Fixed the message box not taking keyboard focus after switching back to a Claude tab in a remote window
* \[VSCode] Fixed one cause of being signed out after opening a window on a slow connection: the login renewal now gets up to 25 seconds to finish
* \[VSCode] Fixed a background agent's message in auto mode opening with text meant for Claude instead of its report
* \[VSCode] Fixed Yes on an edit's permission prompt dropping changes made in the diff tab when the editor took between 10 and 30 seconds to respond
* \[VSCode] Fixed a `/loop` with no interval ending silently when its session stopped or restarted with the window open: the chat now says so, and how to start it again
* \[VSCode] Fixed copying an svn or diff -u patch from a code block with no language dropping its last newline, which made git apply refuse it
* \[VSCode] Fixed the banner that suggests switching to the terminal showing while the Use Terminal setting is already on
* \[VSCode] Fixed key bindings for Accept and Reject Proposed Changes doing nothing when they have an empty `args` field
* \[VSCode] Fixed chat rows showing wrong words: Grep and Glob counts, "Thinking..." after a stop, "No response requested." on reopening, whole paths on Windows, and color codes in slash command output
* \[VSCode] Fixed the panel showing "Something went wrong" when `model` in settings.json is not a string
* \[VSCode] Fixed the MCP servers dialog staying on "Connecting…" until reopened when a server connected or failed within about a minute
* \[VSCode] Fixed `/plugin` running the `/plugin-authoring` skill instead of opening Manage plugins
* \[VSCode] Fixed the Modes menu and the auto mode card being cut off in a narrow or short panel, and long questions from Claude opening scrolled past their first lines
* \[VSCode] Fixed chat links opening a similarly named file when the exact name exists, and multi-line edit links opening at the top of files with CRLF line endings
* \[VSCode] Fixed the chat panel freezing for about 5 seconds on each large edit, in most chats; a very large diff can now show whole lines as changed
* \[VSCode] Fixed the first message running on the first model when two were picked in a row while Claude was still starting
* \[VSCode] Fixed replies that finish while the VS Code window is in the background getting no unread mark
* \[VSCode] Fixed the session list missing sessions started in Claude Desktop or a terminal until the window was reloaded
* \[VSCode] Fixed Claude tabs that share a chat title not reopening after Restart Extensions; this works from the next update on
* \[VSCode] Fixed the Learn Claude Code checklist missing after signing in from the panel, its pop-up being cut off in a narrow side bar, and some of its steps only ticking after a window reload
* \[VSCode] Fixed Option+Enter (Alt+Enter) sending your message instead of adding a new line
* \[VSCode] Fixed teleported sessions: a cancelled teleport offering no branch, the branch notice returning after a checkout or a manual switch, lost titles, and file links not opening the local file
* \[VSCode] Fixed a message with `@browser` being lost when Claude in Chrome could not connect or its install notice was left unanswered
* \[VSCode] Fixed the restart notice disappearing after closing Manage plugins when plugin options were saved
* \[VSCode] Fixed Claude Code restarting and re-running SessionStart hooks in a new chat with GitHub Copilot Chat on and OpenTelemetry export off, or when an extension sets a variable to the same value
* \[VSCode] Fixed some newly opened panels ignoring early clicks on permission prompts and updating only once a second
* \[VSCode] Fixed `/model` closing the model picker without a word while Claude is working
* \[VSCode] Fixed a repeat click replacing or removing something: a second plugin uninstalled, an MCP server disabled, a code rewind or removal confirmed, or a style file replaced
* \[VSCode] Fixed the model button showing the old model again after switching models during a reply
* \[VSCode] Fixed the last letter or paste at four or more cursors being lost when saving a proposed diff right away
* \[VSCode] Fixed Select All and Copy in the chat copying nothing
* \[VSCode] Fixed typing being lost, or stopping the running turn, after a click on the Send or Stop button
* \[VSCode] Fixed a voice dictation error staying above the message box after typing or sending, and not being announced to screen readers
* \[VSCode] Fixed shell output and tool errors spelling out the invisible characters that Persian, Urdu, Hindi, Bengali, Sinhala, Khmer, Lao and other languages need to shape or separate words
* \[VSCode] Fixed a prompt disappearing from the chat when it was sent while the chat was still loading
* \[VSCode] Fixed part of a reply missing from the chat after moving the panel, moving its tab to a new window, or running Reload Webviews while Claude was still replying

**2.1.332**

November 25, 2026

**Added**

* Added skills from MCP servers (beta). They show as `server:skill` in the `/` menu; other skills keep their names
* Added a `PreSkillShellCommand` hook event that can refuse a skill or command's inline shell commands as it loads; on 2.1.331 and older, a settings file naming it opens a dialog at start
* Added "Always deliver" to the prompt for held messages from other sessions
* Added a footer line that stays while a flagged message has your session on a different model, until you pick one with `/model`
* Added an OpenTelemetry `assistant_response` event for text Claude sends through SendUserMessage or Cowork's message tool, when response logging is on
* Added a warning in VS Code and Desktop's Code tab when part of a session couldn't be saved, saying how to save it with `/compact`
* Added a notice in VS Code and Desktop's Code tab when a resumed session's earlier messages weren't loaded, as the terminal already shows
* Added your Cyber Verification Program access tier to the startup header, beside the model name when your tier applies to that model and you're signed in with a claude.ai account
* \[VSCode] Added a notification in more cases when closing a proposed diff leaves the edit unapplied, and stopped the diff notifications on a split copy of an answered diff
* \[VSCode] Added a warning when restoring a conversation with `/rewind` in the side bar stops a self-paced `/loop`
* \[VSCode] Added the installed version to the rows of Manage plugins

**Changed**

* Updated computer use on macOS to newer safety rules, so some actions are refused and typing can be slower
* Changed terminal and VS Code sessions moved to Sonnet 5 or 5.5 on Bedrock Mantle, Agent Platform and Foundry to start in auto mode if no mode is set; set `disableAutoMode` to `"disable"` to stop it
* Changed the `sonnet` model alias on Google Cloud's Agent Platform and Microsoft Foundry to Sonnet 5.5, and Foundry's `opus` alias to Opus 5.5; `sonnet` on Amazon Bedrock stays at Sonnet 4.5
* Changed the default model on Microsoft Foundry to Sonnet 5.5: deploy `claude-sonnet-5-5`, or set `ANTHROPIC_DEFAULT_SONNET_MODEL` to a model you have deployed
* Changed `sonnet` and background requests on Google Cloud's Agent Platform to read `VERTEX_REGION_CLAUDE_5_5_SONNET`; with only the `4_5` variable set they go to `CLOUD_ML_REGION` or `us-east5`
* Changed `--model default` and a Default pick to move to an older model when that model isn't available, instead of stopping with an error; in auto mode, only to a model auto mode accepts
* Changed Microsoft Foundry: Claude Sonnet 4, Opus 4 and Opus 4.1 now count as retired, so step-downs stop above them and a pin to one warns that it was retired
* Changed the Claude apps gateway's built-in model list: Sonnet 5.5 replaces Sonnet 4.5 as its second model, and Claude Desktop starts on it where a policy allows no Opus 4.6
* Changed SDK and `claude -p` mid-turn messages to count as the user's where feature flags aren't fetched, as on clouds or with telemetry off, from Opus 4.8 on; mark relayed text `isSynthetic: true`
* Changed `computer-use` to a reserved skill name on Macs with computer use on: your own skill or command of that name stops loading, and a start-up notice says to rename it
* Changed the default OpenTelemetry `service.name` of desktop Code tab sessions to `claude-code-desktop`; update filters keyed on `claude-code`, or set `OTEL_SERVICE_NAME` to keep the old name
* Changed OpenTelemetry `tool_input` to show only the length of text sent through SendUserMessage or Cowork's message tool, unless response logging is on (`OTEL_LOG_ASSISTANT_RESPONSES=1`)
* Self-hosted runner: Changed `CLAUDE_CODE_OAUTH_TOKEN`: its prefix can now end in `oat02-` as well as `oat01-`. Update proxy rules and log scrubbers that match `oat01-`, and mask the whole value
* Changed `claude self-hosted-runner setup` with no arguments on macOS and Linux to ask for the environment key in the terminal before Claude starts, and to hide it as you paste
* Changed Claude Desktop's Code tab on Anthropic's API to ignore default, side-request, alias and subagent model ids not starting with `claude` in your own settings beside a gateway address
* Changed Claude Desktop's Code tab on Anthropic's API to ignore a `CLAUDE_CODE_AUTO_COMPACT_WINDOW` under 200K in your own settings beside a gateway address; use `/autocompact` instead
* Changed plan mode in the desktop app's Code tab and VS Code to ask for approval instead of refusing when no auto mode safety check can judge a command, for plans entered from Manual or Accept edits
* Changed PgUp and Home to go to No on destructive questions, such as `/clear` from an agent's view
* Changed `/feedback` drafts in the terminal to open on Not now, above separate rows to send the report alone or with the transcript
* Changed tap-mode voice dictation to keep the microphone on until 60 seconds without new words or 10 minutes, up from 15 seconds and 2 minutes, then keep the text unsent; the next tap adds to it
* Changed tap-mode voice dictation to stop when you send the prompt, and to stop and say why when you edit it, a panel covers it, or the connection or a separate recorder program is lost
* Changed `/schedule`, permission prompts and `/loop`'s cloud offer to say "cloud scheduled task" instead of "routine" or "cloud schedule"; `/routines` still works
* Changed model switches from the Claude mobile app or claude.ai to keep the effort level you saved for the previous model when none is saved for the new one
* Changed the `hint` a mod's `PromptHint` hook receives to leave out the hint for selected text when the fullscreen footer has a label on its right
* Changed `awsCredentialExport` to time out after 10 minutes instead of waiting forever
* \[VSCode] Changed voice dictation to stop by itself after 60 seconds without recognized speech or 10 minutes, up from 15 seconds and 2 minutes, so the microphone can stay on longer
* \[VSCode] Changed voice dictation to stop, and say why, when the microphone stops sending audio or the panel stays hidden

**19 improvements**

* Improved `claude plugin marketplace add` on Windows to wait and try again in some cases when another program, such as a virus scanner, briefly holds the downloaded files
* Windows: Improved stability on some company PCs, where Claude Code could exit with no output shortly after start
* Improved computer use setup: the Screen Recording permission prompt can now restart Claude Code and resume the chat
* Improved computer use to take less context until Claude uses it
* Improved the error when a proxy or gateway cuts or damages a compressed response: a turn now ends in plain words instead of raw "ZlibError fetching" text
* Improved `/context`: shorter output in fullscreen, so the total is less likely to scroll off in a short window, and the legend names its unit once
* Improved peak memory use and speed of `/usage` on machines with many recent sessions
* Improved `/permissions` to refuse a rule that would be skipped at the next start, such as `rm -rf` with no tool name, and to show the reason
* Improved resuming a session in Code Mode: Claude is now told up front that its earlier script variables are gone
* Improved Claude in Code Mode to confirm before discarding worktree changes, to read artifact files before publishing them, and to update an existing artifact instead of creating a second one
* Improved Code Mode's tool search to show long MCP tool descriptions whole where they fit, as a cut description could lead to wrong calls
* Linux: Improved the Ctrl+V message to name the package to install (`wl-clipboard` or `xclip`) when images can't be read from the clipboard
* Improved recovery for long conversations behind a proxy or gateway with a request size limit, where every message and `/compact` failed with a 413
* Improved Glob speed in large local folders on Windows machines with 6 or more CPUs: folders are walked in parallel, and a search stopped at its time limit now lists what it found
* Improved memory use when resuming a long conversation
* Improved memory use at startup with MCP servers that list many tools
* Improved memory use of `claude -p` and SDK-hosted sessions at the start of a conversation
* \[VSCode] Improved the time it takes to open the Claude panel and long sessions, performance while long replies stream, and the speed of reading diagnostics in very large workspaces
* \[VSCode] Improved commands and one-line output opened in a plain text tab: they now wrap

**93 bug fixes**

* Fixed `claude auth login` reporting `Login successful.` when a claude.ai login could not be saved: it now exits 1 and says what to check, such as a leftover lock file or a full disk
* Fixed Read, @-mentions and compaction hanging on a named pipe that nothing writes to, such as a `.env` mounted by a locked secrets manager; the read now fails after 20 seconds
* Fixed turns ending in "Prompt is too long" after repeated auto-compaction failures when one more compaction at the context limit could have kept them going
* Fixed compaction failing when a summary kept running past the output limit: after three cut-off replies, the last try now asks for a shorter summary
* Fixed a freeze when a permission rule or hook condition with several wildcards was checked against a long command
* Fixed freezes and runaway memory use in most cases while a hook prints output without end
* Fixed a freeze and context overflow when a hook blocks or fails during a turn, or after `/compact`, with a very large log; text over about 50,000 characters is now shortened
* Fixed the terminal freezing, and ignoring Ctrl+C, while a local MCP server floods its standard output
* Fixed a freeze when a prompt or piped input holds an `@` followed by a very long unbroken string, such as minified CSS with an embedded font
* Fixed a long freeze when opening a rewind point after a large tracked file was rewritten
* Fixed SSE MCP servers hanging or refusing every tool call after their event stream was cut and came back on a new endpoint or not at all, until reconnected by hand
* Fixed Remote Control showing a session in the desktop app, VS Code or the Agent SDK as running while it waited there on a dialog or an MCP server's question
* Fixed a usage limit being reported as reached to Remote Control, IDE and SDK clients after it had already reset
* Fixed CLAUDE.md and rules files being sent to the model a second time, in most cases, after a session moves into a worktree under `.claude/worktrees` with EnterWorktree or is resumed there
* Fixed tool calls that never ran being counted as done in a claude.ai chat's summary line after you declined a permission prompt in a session that had restarted
* Linux: Fixed the Bash edit diff showing an unchanged symlink as edited after Claude had read the file through it
* Fixed resuming a session and `/stats` freezing for seconds when a transcript holds many damaged lines
* Fixed a family name such as `sonnet` in `--fallback-model` being dropped when `availableModels` allows only an older version of it
* Fixed keys lagging for seconds while `/stats` reads large session transcripts, also after the dialog is closed, and with debug logging on while a language server floods its stderr
* Fixed a session failing when the cloud refused its default model and an `availableModels` list that isn't enforced named neither it nor an older model of that family
* Fixed an enforced list of older models failing on Google Cloud's Agent Platform and Foundry when the first is refused: it now steps down to the next in that family, if listed newest first
* Fixed `opus` failing on Bedrock, Google Cloud's Agent Platform and Foundry behind a gateway that refuses a model in its own words: it now steps down to an older model that answers
* Fixed the start-up model upgrade offer on Bedrock and Google Cloud's Agent Platform naming a model that your `availableModels` list leaves out
* Fixed Bedrock sub-agents failing when your account lists no profile for their model in the parent's region: they now use the model's own profile, which can be outside that region
* Fixed Foundry sessions leaving a model family when an admin's list blocks the version `sonnet`, `opus` or `haiku` points to: they now use its newest allowed version under a built-in or mapped name
* Fixed the `sonnet` alias on Bedrock Mantle resolving to Haiku 4.5: it now means Sonnet 5, not Sonnet 5.5, and an account without Sonnet 5 gets an error, so enable it first
* Fixed Ctrl+C at the prompt starting a new turn, and a double Ctrl+C not exiting, when a background agent it stopped had an unread subagent report
* Fixed `/install-github-app` ticking a workflow again after going back with Esc
* Fixed dictated text past 10,000 characters being lost
* Fixed raw "JSON Parse error" and "The operation was aborted." API errors when the non-streaming retry got a broken response or was interrupted
* Fixed Esc not stopping computer use between actions on macOS when Claude Code's window or an app you allowed is in front; an Esc meant for that app's popup now stops computer use instead
* Fixed a rare hang when a helper command, such as an API key helper, ran past its time limit
* Fixed selecting text in fullscreen pushing the footer's right-hand label onto a second row, which moved the text under the mouse and could copy the wrong line
* Fixed a PreToolUse hook's reason for asking not showing on terminal Read, Grep, Glob, Edit and Write prompts (anthropics/claude-code#102892, anthropics/claude-code#105343)
* Fixed `temp_*` folders piling up in `~/.claude/plugins/cache` when a downloaded plugin couldn't be copied into place
* Fixed `--effort` being ignored when starting an interactive session with `--environment` while `CLAUDE_CODE_EFFORT_LEVEL` is set to the same level
* Fixed headless and cloud sessions reporting a foreground fork's Agent call as finished the moment the fork started
* Fixed local MCP servers seeing a new session ID after a Remote Control session's process restarts
* Fixed idle compaction being skipped for subscribers still well under their weekly limit
* Fixed an @-mentioned text file with an extension being silently dropped when even its first 2,000 lines exceed the read limit; Claude is now told its size and how to read it
* Fixed the plugin "not cached" error pointing to `/plugin` instead of `/reload-plugins`, the command that reloads plugins
* Fixed self-hosted runner sessions failing their first clone under Anthropic-managed git when the machine's git config has an `includeIf "gitdir:"` or (git 2.44 to 2.46) `"onbranch:"` section
* Fixed replies that start with phrases like "You've used" or "You've hit your" showing as a red usage limit error
* Fixed a resumed conversation sometimes missing its last messages after a crash or kill on Bedrock, Google Cloud's Agent Platform, Foundry and other third-party providers
* Fixed NotebookEdit saving an invalid notebook when an edit changes a cell's type; turning a cell with attachments into code is now refused
* Fixed a long README in a design system moved from standalone Claude Design losing its list of files to load when Claude starts a deck or design
* Fixed MCP tool calls failing with "malformed task handle" when the server's task ID is longer than 128 characters; IDs of up to 1,024 characters now work
* Self-hosted runner: Fixed `--configure-git` sometimes reporting a hung `git --version` as a git that isn't on PATH
* Fixed task ids being reused and deleted tasks coming back when several tasks were deleted or updated at once, and TaskGet listing completed tasks as blockers
* Fixed stale and repeated rows in the fullscreen Ctrl+R history picker when prompts share a timestamp
* Fixed Code Mode silently skipping a tool call whose input has a list of over 4,096 items, and freezing on a very large typed array in a tool's input, which is now refused
* Fixed Code Mode leaving a message unanswered when it was typed during a command and Esc was pressed before Claude replied; the message now starts a new turn, which a second Esc stops
* Fixed Code Mode not telling Claude when a slow command moved to the background and left its script with empty output, or of the time limit on background commands in `claude -p` and the Agent SDK
* Fixed Code Mode sometimes waiting for minutes on a command that had already been stopped
* Fixed a typed slash command's inline shell commands not running in Code Mode after a background script's output arrived
* Fixed Code Mode sessions in the Agent SDK and `claude -p` sometimes losing Claude's last reply on resume after being stopped while a script was running
* Remote Control: Fixed sessions hosted by the desktop app or VS Code showing as idle while /compact runs
* Fixed a session sometimes losing its "needs input" status after a background task's report in Claude Desktop
* Fixed Grep: -o missing an empty match at the end of a file with no last newline, -o with multiline adding an empty line or misnumbering lines in non-UTF-8 files, and -A and -B ignored beside a zero -C
* Fixed unbinding a chord in `keybindings.json` still leaving its first key waiting for a second when it was spelled `meta` and bound as `alt`, or the reverse
* Fixed moving an empty session to the background sometimes failing with "Couldn't load transcript from file"
* Fixed OpenTelemetry reporting a failed `mcp_server_connection` event at each start for a built-in server that isn't turned on for the account
* Fixed Esc not stopping a Bash command while it waited for its file diff in large or slow git repositories, which held the next message
* Fixed pasted links and relative paths ending in an image file name appearing late and swallowing an Enter pressed right after
* Fixed `/mcp reconnect all` and `/mcp disable all` counting a built-in server that isn't turned on for the account
* Fixed interrupting a turn while a mod's `turn.step` hook was waiting showing "user-cancel" as an error instead of "Interrupted"
* Fixed `~/.claude.json` being reported as corrupted when another session was in the middle of saving it
* Fixed web searches failing with an API error when Claude's list of allowed or blocked domains was empty or had duplicates
* Fixed resuming a paused workflow in Code Mode waiting for minutes while other background work was running
* Fixed subagents in Code Mode failing with "Agent stalled" and losing their command when a script ran for more than 10 minutes
* \[VSCode] Fixed Rewind staying on "Checking code changes…" while Claude's process hung at its start
* \[VSCode] Fixed the model picker's arrow keys starting from the wrong row right after it opens, and screen readers not announcing its highlighted model when opened with `/model` or the command menu
* \[VSCode] Fixed the diff view's "Copy deleted line" and "Copy changed line" copying a different line than they name, and a double-click near the bottom copying unasked
* \[VSCode] Fixed the blocked microphone's tooltip being cut off, long addresses running out of Web Fetch rows, usage bars looking full in High Contrast, and a Thinking row jumping away when clicked
* \[VSCode] Fixed a second Logout in the same window reporting success while the first was still running, and added a Show logs button to the error when logout fails
* \[VSCode] Fixed the chat showing no notice when a background command, agent, workflow or monitor finished while Claude was idle
* \[VSCode] Fixed forking a conversation, opening and saving memories, and creating project output styles failing on NTFS drives in VS Code 1.101 and 1.102 on Windows 11 24H2 and later
* \[VSCode] Fixed Web Fetch showing "Fetched from" with a success dot when the site returned an error or a redirect that wasn't followed
* \[VSCode] Fixed the compaction summary showing as your own prompt, and in Rewind and prompt history, after reloading, resuming or forking a compacted conversation
* \[VSCode] Fixed `spinnerVerbs` from Claude Code user and managed settings being ignored
* \[VSCode] Fixed right-to-left text from mods showing its punctuation on the wrong side, and a mod's band or pane filling only part of its width when the panel font has no box-drawing characters
* \[VSCode] Fixed an empty, locked editor pane staying beside the next file or Claude tab after the last Claude tab was closed
* \[VSCode] Fixed a session rename that cannot be saved reverting silently, and screen readers not hearing a session's status, which session is open or which groups are collapsed
* \[VSCode] Fixed a hidden panel's notice not naming the waiting session, Hebrew and Arabic questions reading out of order, and a question cut off when Claude's process ended showing only a red dot
* \[VSCode] Fixed a sign-in that failed with no error message returning to the sign-in screen with nothing shown, and an authentication error still looking current after you signed in again in that tab
* \[VSCode] Fixed the chat moving when a menu opened over some banners, and an agent's tool call count shrinking in long sessions; it now shows how many of the calls are listed
* \[VSCode] Fixed most links to files without an extension, to folders, and with a line and column doing nothing
* \[VSCode] Fixed queued messages and attached files showing in reverse order after a conversation was reopened
* \[VSCode] Fixed a question that ended in an error showing "Something went wrong" when its stored result had no text
* \[VSCode] Fixed redacted thinking showing as "Unsupported content type"
* \[VSCode] Fixed the message box not underlining the word that an input method (IME) is composing
* \[VSCode] Fixed a held Up key replacing an unsent message with an earlier prompt, and Down not bringing the message back after the recalled prompt got a new line or was cleared
* \[VSCode] Fixed `/model` completed with Tab sometimes switching the model, and closing the model picker right away when nothing is running

**2.1.331**

November 23, 2026

**Added**

* Added Code Mode support in terminal sessions on Amazon Bedrock, Google Cloud's Agent Platform, Microsoft Foundry and Claude Platform on AWS
* Added `oidc.groups_jsonpath` to the Claude apps gateway, to read groups from the matching entries of a list of objects with a small subset of JSONPath (RFC 9535)
* Added an API connectivity section to `claude doctor` that reports whether the API can be reached, with the HTTP status or the error, or says why it wasn't tested
* Added a notice when tap-mode voice dictation stops by itself, after 15 seconds without recognized speech or at its 2-minute limit
* Added `CLAUDE_CODE_DISABLE_RESPONSE_COMPRESSION` to ask for uncompressed model responses behind a proxy that cuts compressed ones off; not advised yet for self-hosted runners or Remote Control
* Added `CLAUDE_GATEWAY_IDP_CONNECT_BY_HOSTNAME=1` for Claude apps gateways: with `oidc.use_proxy: true`, sign-in requests hand the proxy an `https` IdP's hostname even with `NO_PROXY` set
* Added `gen_ai.usage.*`, `gen_ai.response.model` and `gen_ai.operation.name` to `claude_code.llm_request` trace spans; `gen_ai.usage.input_tokens` includes prompt cache tokens
* Added `optionalDependencies` to plugin manifests: plugins that install with the plugin listing them and can be disabled or uninstalled on their own
* \[VSCode] Added a warning and a link to the revoke page when you log out and the request to revoke your claude.ai login isn't confirmed
* \[VSCode] Added a notice before sending a very large selection or attached text file, and advice under "Prompt is too long" that names the large part and what to do next
* \[VSCode] Added "Add Cell to Chat" to the notebook cell menu, which attaches a cell with its outputs or error
* \[VSCode] Added "Fix with Claude Code" as a quick fix for errors and warnings and to failed tests in the test peek and the Test Results view, which puts the problem into the chat box
* \[VSCode] Added "Add to Chat" to the right-click menu of changed files in the Source Control view
* \[VSCode] Added "Resolve Merge Conflicts" to the editor title of a file with merge conflicts and to the Merge Changes group in Source Control

**Changed**

* Changed the questions for stopping auto-connect in `/ide` and for `/clear`, `/compact` or `/rewind` in a subagent's view to list Yes first; they still start on No, so Down then Enter now answers No
* Changed what a `PermissionDenied` hook's `retry: true` tells Claude: make the refused call again only if you asked for that call
* Changed in a future release, on or after November 30, 2026: plugin marketplaces in managed `extraKnownMarketplaces` will auto-update by default. To opt one out, set `"autoUpdate": false` on its entry
* Windows: Changed start-up with managed settings in the registry: check them before upgrading, as an `HKLM` policy outranks `managed-settings.json` and a broken value can stop the start
* \[VSCode] Changed saving a proposed diff to accept it only after you click or type in its proposed (right) side; a notification says when a save is refused or a close with Save applies nothing
* \[VSCode] Changed diffs from a terminal session to open without moving keyboard focus, and beside a file with unsaved changes; to answer, click Accept or use the terminal
* \[VSCode] Changed permission cards to show only Yes and No when `allowManagedPermissionRulesOnly` is set and the card would offer an allow rule; key 2 on those cards now answers No
* \[VSCode] Changed a Claude tab to ignore Enter and show a notice when its Find box has lost the keyboard

**18 improvements**

* Improved typing speed in screen reader mode, most of all in long sessions
* Improved start-up time: a session started soon after another no longer waits for the model list, and one outside a git repository without `.claude/settings.local.json` no longer waits on git
* Windows: Improved the speed of the first Bash command in a session on machines with no custom shell start-up files
* Improved the plugin auto-update notice to name plugins it newly installs as dependencies, separately from updated plugins
* Improved Code Mode tool search to show more of an MCP tool's description, with its limits, formats and defaults
* Improved the Console sign-in link shown by /login and `claude auth login --console`: it is now much shorter
* Improved Claude's list of your artifacts: it now marks web pages, so Claude is less likely to try opening one with the Claude Docs connector
* Improved the folder trust prompts in short terminals: fullscreen `/cd` and `/add-dir` show their choices in fewer rows, and the prompt at launch keeps the folder path in view when it has many warnings
* \[VSCode] Improved the time to the first reply in a new folder when the Python extension is installed and the folder has no Python
* \[VSCode] Improved the sign-in screen to say when it opened because a request was refused
* \[VSCode] Improved the speed of opening, restoring and switching back to long conversations, most of all with many file edits or where git is slow
* \[VSCode] Improved responsiveness in long chats: smooth typing and large file writes while a reply streams, faster permission prompts, and far less freezing on send with accessibility support on
* \[VSCode] Improved startup and memory use: the panel and new chat tabs open faster, a first message in a new tab is answered sooner, and on Pro and Max plans the folder trust dialog comes up sooner
* \[VSCode] Improved speed in remote windows (SSH, WSL, containers): the panel starts, replies appear and sessions reopen faster
* \[VSCode] Improved the time to a response for the first message after a chat has been idle for a few minutes on a machine that is low on memory
* \[VSCode] Improved how fast chats start, open from history and come back after a restart on slow or antivirus-scanned disks
* \[VSCode] Improved how fast diffs appear in reopened conversations, and removed diff menu entries that did not work
* \[VSCode] Improved the @ file menu to list the files of open editor tabs first, the most recently used on top

**95 bug fixes**

* Fixed MCP tool calls hanging for up to 30 minutes on some malformed replies from a local or WebSocket server
* Fixed PushNotification telling a headless run, such as a scheduled one, that the terminal was active in its first minute, instead of saying whether a mobile push was requested
* Fixed `/install-github-app` skipping the repository step after setup warnings when no repository was found, and Esc not going back from its workflow list and sign-in steps
* Fixed one-line tool results cut with no ellipsis in narrow windows, Markdown stars in the Auto mode tab of /permissions, and a hook's reason to stop a forked skill showing twice
* Fixed `/diff` hiding its key hints and not selecting files in windows of 24 to 26 rows, and leaving out files added with `git add -N` in a repository with no commits
* Fixed the first-run theme list showing too few themes in short windows, and /usage and other tall screens coming out garbled there
* Fixed `/bug` in fullscreen hiding its Yes and No answers behind a long report, and Yes staying out of view in very short windows
* Fixed /compact and auto-compact sometimes losing part of the conversation summary when the summary quoted certain XML tags
* Fixed Claude not being told when permission rules on the Agent tool dropped its queued message to a subagent that had already ended
* Fixed a Remote Control message sometimes showing above the reply that was finishing when it was sent
* Fixed Stop hooks that read the transcript missing the last reply in Claude Desktop; SubagentStop hooks now wait for it too
* Fixed turns and subagents failing in cloud sessions, or timing out on long replies elsewhere, when a reply went silent while Claude was still thinking; Claude Code now tries the request once more
* Fixed Esc and Stop waiting about a minute or more when the contents of a cloud or network file that Claude is reading stall
* Fixed Code Mode sessions resumed with `--resume` or `--continue` in another permission mode losing thinking and the prompt cache; one begun in a mode that asks keeps that mode's limits on scripts
* Fixed Code Mode sending a request about every second when a `!` or slash command was typed while a script was running
* Fixed an interrupted or failed plugin update leaving a partial plugin folder that later loaded with skills or other components missing (anthropics/claude-code#102186)
* Windows: Fixed file writes on FAT32 and exFAT drives asking for permission every time in some plugin sessions
* Fixed Claude failing to read a notebook that has a null output or an error output with no traceback
* Fixed a rewind deleting files after a restore had failed
* Fixed auto mode sometimes refusing Claude's call to stop a /loop, which left the next wake-up to fire
* Fixed a Workflow agent's background shells and MCP servers sometimes being left running after it handed back its report
* Windows: Fixed `/desktop` downloading the older Claude Desktop installer, and asking for an update when an older install's folder was left behind
* Fixed `claude plugin install`, `marketplace add` and similar commands hanging with no output when managed settings needed an approval that could not be asked for
* Fixed a permission rule on a subagent's model, such as `Agent(model:*)`, blocking Claude's follow-up message to a subagent started on this version with no model named
* Fixed PermissionRequest hooks not saving `Skill(name:*)` allow rules outside local settings
* Fixed "Ask your admin" asking to raise your own limit when your team's pooled group budget blocked you, and saying "Request sent" when an admin had approved your request in the last few minutes
* Fixed Code Mode losing the middle of a long script output; Claude now gets a path to the uncut text (anthropics/claude-code#111373)
* Fixed hold-to-talk dictation stopping early and losing words when Claude Code was busy
* Fixed Code Mode with `--bare` not telling Claude what its scripts can call
* Fixed a crash when a custom API endpoint returned a tool call with no tool name; the call now fails with an error and the session continues
* Windows: Fixed a possible crash when the machine is almost out of memory
* Fixed the CLI freezing on some replies, and quoted text sometimes going missing or showing twice
* Windows: Fixed Claude Code refusing to start when managed settings in the registry contain non-ASCII characters such as Japanese (anthropics/claude-code#93280)
* Windows: Fixed Remote Control clients showing no steps for a new subagent
* Fixed @-mentions written as `@file#10-12` attaching the whole file instead of those lines
* Fixed Claude misreading a pasted artifact invitation link; it now asks you to accept the invitation and paste the artifact's own link
* Fixed sandboxed Bash commands sometimes failing to start on a full temp disk, for sandboxes whose file rules keep commands out of the temp directory
* \[VSCode] Fixed raw tags for selected code under a reworded prompt, the mode button flashing Manual, the slash menu hiding its highlighted row, a broken sign-in image, and a blinking Accept/Reject bar
* \[VSCode] Fixed a forked conversation overwriting the original conversation's plan file; a fork or rewind that can't copy the plan now shows a warning
* \[VSCode] Fixed voice dictation saying no speech was recognized when its connection closed or never opened; it now says the connection was lost or couldn't connect
* \[VSCode] Fixed an unsent side question being lost when its panel closes
* \[VSCode] Fixed Escape stopping Claude after renaming a session, and typing going nowhere after closing the session history with Escape
* \[VSCode] Fixed Rename, Mark as Unread and Add to Group saying "still connecting" on a tab that resumed a session from its history
* \[VSCode] Fixed wide tables and long paths cut off, long errors hiding their close button, errors out of view in the Add MCP server form and Chrome dialog, and plugin pictures ignoring the editor theme
* \[VSCode] Fixed later prompts and the message box covering the Rewind code dialog, and focus jumping from "Never mind" to "Rewind" when it finishes checking files
* \[VSCode] Fixed the command menu keeping an earlier match highlighted while you type more in its filter, so Enter could run the wrong row
* \[VSCode] Fixed the @ menu showing "No files found" before its first search results arrived, or when it couldn't search all files of a very large workspace, which it now says
* \[VSCode] Fixed Escape stopping Claude at a Remove or Delete confirmation in MCP, Hooks and Memory dialogs, on a side question panel's button or link, and on the Bookmarks button with its panel open
* \[VSCode] Fixed empty boxes showing instead of the + and − signs in diffs (anthropics/claude-code#73069)
* \[VSCode] Fixed the chat no longer following Claude's reply after the panel was resized, or hidden and shown again
* \[VSCode] Fixed a chat left in bypass permissions mode reopening in Auto mode instead of your initial permission mode when settings disable bypass
* \[VSCode] Fixed the chat panel freezing on some CSS code blocks and diffs
* \[VSCode] Fixed the context usage indicator disappearing after an API error, "Prompt is too long", or a slash command
* \[VSCode] Fixed a message queued behind a queued /clear being lost
* \[VSCode] Fixed Manage Plugins losing its search box or showing no message when a search has no match, and not saying that the list of available plugins failed to load
* \[VSCode] Fixed proposed changes to notebooks and files with a custom editor opening in a tab with no Accept or Reject that stayed open after the answer
* \[VSCode] Fixed the spend limit message telling Team and Enterprise members to run `/usage-credits`, which can't send a request to their admin from the panel
* \[VSCode] Fixed a written message being wiped by Tab on a command in the "/" button's menu or by a click on an onboarding suggestion
* \[VSCode] Fixed Claude continuing to edit files after you rewind code while it is working
* \[VSCode] Fixed typed text being lost after /tasks, /copy, /export, a skipped /feedback, or /plan while already in plan mode
* \[VSCode] Fixed the question card dropping a typed "Other" answer on Ctrl/Cmd+Enter, and sending the word "Other" when nothing was typed
* \[VSCode] Fixed the panel showing "Something went wrong" for a conversation in which a gateway sent a tool call with no name
* \[VSCode] Fixed unsaved changes being missed, and Claude's edit being overwritten by the next save, in a folder opened through a symlink
* \[VSCode] Fixed @-mentions attaching nothing, or another file of the same name, after Claude changed folders with `cd`
* \[VSCode] Fixed the arrow keys replacing typed text with an old prompt while selecting, and dropping edits to a recalled prompt
* \[VSCode] Fixed an @-mention added while a permission prompt was open being lost
* \[VSCode] Fixed shortcuts such as Ctrl+1, Alt+1 or Ctrl+Space answering an open dialog, which could restore files in the rewind confirmation or switch the git branch
* \[VSCode] Fixed prompts that start with a file path or code comment being sent without the selected code and having no fork or rewind menu
* \[VSCode] Fixed file links in the chat ignoring your editor associations for files in the workspace, except notebooks (anthropics/claude-code#81482)
* \[VSCode] Fixed selected lines staying attached to your next message after their file's tab was closed
* \[VSCode] Fixed new sessions starting in Edit automatically after pressing Shift+Tab through it to reach Plan mode
* \[VSCode] Fixed an edited command on the permission prompt running without the line breaks that were typed or pasted into it
* \[VSCode] Fixed a newly opened Claude tab not focusing its message box, or taking the keyboard late from the terminal or command palette and sending the typed text as a prompt
* \[VSCode] Fixed Alt+K line ranges such as `@app.ts#5-10` sending the whole file, or its first 2,000 lines, instead of the selected lines
* \[VSCode] Fixed diff tabs opening out of order when several subagents wait for approval, and a later edit to the same file cancelling an earlier one
* \[VSCode] Fixed Enter rewriting a message or running a menu action when a `/word` such as the path `/api` stands beside other text, and running a typed slash command without its arguments
* \[VSCode] Fixed Electron apps and extension tests failing to start from Claude, a hook or an MCP server; a wrapper, hook or server that runs VS Code as Node must now set `ELECTRON_RUN_AS_NODE=1`
* \[VSCode] Fixed Claude not being told when you reject part of a proposed edit or change it in the diff view before accepting
* \[VSCode] Fixed Escape on a permission prompt sending a half-typed instruction to Claude instead of cancelling
* \[VSCode] Fixed Ctrl+J and Ctrl+O in the chat also opening VS Code's terminal or Open File dialog on Windows and Linux
* \[VSCode] Fixed the @ menu inserting the wrong file on a quick Tab or Enter, and Enter not sending a prompt that ends in an @word with no matching file
* \[VSCode] Fixed new Claude tabs staying blank and the side bar failing to load after closing a tab while Claude was still starting
* \[VSCode] Fixed a quick double click in the panel pressing a button or row that appeared after the first click, or starting a second compaction from the context usage circle
* \[VSCode] Fixed switching models failing with "Settings file is not valid JSON" when settings.json is empty or starts with a byte order mark
* \[VSCode] Fixed memory growing with each fork or rewind of a long conversation until the window was reloaded
* \[VSCode] Fixed plan comments not showing on the plan approval card in Focus view
* \[VSCode] Fixed file links without a line number moving the cursor of an open file to line 1
* \[VSCode] Fixed a missing notification when a conversation running behind another one in the same panel needs a permission or an answer
* \[VSCode] Fixed Manage Plugins not loading when Claude Code is slow to start or fails to start, so a plugin that blocks startup can be turned off
* \[VSCode] Fixed proposed diffs showing and saving garbled non-ASCII text when `files.encoding` is not UTF-8
* \[VSCode] Fixed approved edits and writes saving right-to-left marks as literal `\u200F` escapes on lines with Hebrew, Arabic or Persian text
* \[VSCode] Fixed a model pick being ignored for the next message when Claude's process had ended or was still starting
* \[VSCode] Fixed Rewind showing "No active session" after Claude's process had ended
* \[VSCode] Fixed typing @ leaving a helper process running per tab when no browser is connected, except when Claude in Chrome's service can't be reached
* \[VSCode] Fixed the session list opening every transcript at once, which stalled the editor's extensions and could leave sessions out in projects with many sessions

