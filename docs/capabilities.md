# Capabilities

What is built, what is planned, and what is deliberately left out. This record replaces the original build order; [ARCHITECTURE.md](../ARCHITECTURE.md) holds the design, and each package's `README.md` holds its own behavior in detail.

## Built

| Area | Package | Status |
| --- | --- | --- |
| Core | `kernel`, `editorial`, `engine`, `llm`, `locale`, `ui`, `site` | Built. The engine runs poll, read and deliver with leases, retries, pacing, quiet hours, incidents and maintainer notices. |
| Changelog pages and GitHub projects | `source-changelog` | Built. Page diffs (Claude Code, ChatGPT & Codex, Antigravity parsers) and GitHub releases, falling back to tags and the changelog file. |
| Hacker News | `source-hn` | Built, with its trend board at `/s/hn/trend`, a title screen on the `fast` role, and revisions when a published story runs hotter or its discussion grows. |
| Reader submissions | `source-submissions` | Built: a passphrase form and an MCP endpoint behind a bearer token. Publishing anyway (`force`) needs a platform that identifies readers. |
| Discord output | `output-discord` | Built; the `personal` deployment's news and maintainer channels. |
| Slack output | `output-slack` | Built, with an injectable transport; no deployment uses it yet. |
| Reader site | `site`, `ui` | Built: timeline, entry and status pages, source pages and panels, mounting under a path prefix, the write boundary for actions. |
| Memory platform | `platforms/memory` | Built: tests, the offline run and `mise run serve`. |
| Cloudflare platform | `platforms/cloudflare` | Built: one Worker with D1, R2 and three queues; identifies nobody. |
| Personal deployment | `deployments/personal` | Built and deployed by CI on every push to `main`; see its runbook. |

The original build order (skeleton, first changelog slice, Cloudflare and the first deployment, the rest of the changelog family, Hacker News, timeline and visual design, X accounts, submissions) is complete except for X accounts.

## Planned

- **X accounts** (`source-x`). Blocked on the first open question below. The design already fits it: a scheduled-list source with no special case in the engine.
- **Judging stored inputs again under a new rule.** The design calls for an explicit operator command with a time bound and a preview; it does not exist yet, and nothing re-judges on deploy.
- **Identity on Cloudflare.** `Platform.identify` exists, and the memory platform accepts one for tests; the Cloudflare platform identifies nobody, so `force` answers 403 there.

## Deliberately not built

Translation and polish stages, per-language documents, a configuration database and its admin and drift tooling, a generic item state machine, clustering, budgets, update alerts, more than one storage adapter before a second platform exists, and Discord as an event source.

## Open questions

1. How selected X accounts are listed: the predecessor can read one known post but cannot list an account's posts.
2. Whether an always-on event listener is ever needed; nothing in this design depends on one.
