# Capabilities

This page tracks what is built, what is planned, and what is deliberately left out, replacing the original build-order checklist. [ARCHITECTURE.md](../ARCHITECTURE.md) covers the system design, and each package's `README.md` documents its own behavior.

## Built

| Area | Package | Status |
| --- | --- | --- |
| Core | `kernel`, `editorial`, `engine`, `llm`, `locale`, `ui`, `site` | Built. The engine runs poll, read, deliver and digest with leases, retries, pacing, incidents and maintainer notices. |
| Changelog pages and GitHub projects | `source-changelog` | Built. Page diffs (Claude Code, Codex, Antigravity parsers) and GitHub releases, falling back to tags and the changelog file. |
| Hacker News | `source-hn` | Built, with its trend board at `/s/hn/trend`, a title screen on the `fast` role, and revisions when a published story runs hotter or its discussion grows. |
| Reader submissions | `source-submissions` | Built: a passphrase form and an MCP endpoint behind a bearer token. Publishing anyway (`force`) needs a platform that identifies readers. |
| Linked pages | `kernel`, `engine`, `platforms/cloudflare` | Built: Hacker News and submissions stop on walls and denials, keep readable prefixes of oversized text, read a complete shell's `noscript` article, and recover text from complete PDFs and verified GitHub PDF viewers when a converter is bound. Both log one `linked_page.read` line per attempt. Planned: rendering a shell in a browser. |
| Digests | `digest`, `engine`, `site` | Built: the daily brief, written each morning from the day's listed entries, published on the site and sent to the news channel; the weekly report, written each Monday in steps from the week's original texts, on the site only. |
| Discord output | `output-discord` | Built; the `personal` deployment's news and maintainer channels. |
| Slack output | `output-slack` | Built, with an injectable transport; no deployment uses it yet. |
| Reader site | `site`, `ui` | Built: timeline, entry, digest and status pages, source pages and panels, mounting under a path prefix, the write boundary for actions. |
| Operator re-read | `engine`, `llm`, `output-discord`, `deployments/personal` | Built: `mise run reread` re-reads entries in production with the chain or one pinned target, lets the new result replace the old one, and with `send` posts an entry already posted once more, marked as updated (`auto`, `send` or `skip`). |
| Memory platform | `platforms/memory` | Built: tests, the offline run and `mise run serve`. |
| Cloudflare platform | `platforms/cloudflare` | Built: one Worker with D1, R2 and three queues; identifies nobody. |
| Personal deployment | `deployments/personal` | Built and deployed by CI on every push to `main`; see [its runbook](../deployments/personal/README.md). |

The original build order (skeleton, first changelog slice, Cloudflare and the first deployment, the rest of the changelog family, Hacker News, timeline and visual design, X accounts, submissions) is complete except for X accounts.

## Planned

- **X accounts** (`source-x`). Blocked on the first open question below. The design already fits it: a scheduled-list source with no special case in the engine.
- **Judging stored inputs again under a new rule.** The design calls for an explicit operator command with a time bound and a preview; it does not exist yet, and nothing re-judges on deploy.
- **Identity on Cloudflare.** `Platform.identify` exists, and the memory platform accepts an implementation for tests; the Cloudflare platform identifies nobody, so `force` returns 403 there.

## Deliberately not built

The following are out of scope by design: translation and polish stages, per-language documents, a configuration database with admin and drift tooling, a generic item state machine, clustering, budgets, update alerts, multiple storage adapters before a second platform exists, and Discord as an event source.

## Open questions

1. How selected X accounts are listed: the predecessor can read one known post but cannot list an account's posts.
2. Whether an always-on event listener is ever needed; nothing in this design depends on one.
