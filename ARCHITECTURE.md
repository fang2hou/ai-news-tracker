# Architecture

AI News Tracker turns scattered signals (tool changelogs, GitHub projects, Hacker News, reader submissions, and later selected X accounts) into a judged feed: what happened, why it is worth an engineer's time, and where the original is. It publishes to a server-rendered reader site and to notification channels.

The `personal` deployment runs as one Cloudflare Worker: a cron tick every minute, three queues (poll, read, deliver), D1 for the stores, R2 for blobs, static assets beside the Worker, and the reader site with its source pages and the submissions MCP endpoint on the same origin. The predecessor, an earlier implementation of this project whose repository has since been deleted, is a reference for tuned behavior and content only; its structure is not carried over.

| Read next | For |
| --- | --- |
| [docs/contracts.md](docs/contracts.md) | The source, page, action, presentation, store, document, output and composition contracts |
| [docs/design.md](docs/design.md) | Scheduling and isolation, verdicts, delivery, prompts and models, locale, the reader site, failures, testing |
| [docs/capabilities.md](docs/capabilities.md) | What is built, what is planned, what is deliberately not built, open questions |
| [docs/adr/](docs/adr/) | Decisions that depart from the shared engineering guidelines, with the alternatives and their consequences |

## Vocabulary

| Term | Meaning |
| --- | --- |
| Source | A module that watches one kind of upstream and owns everything specific to it |
| Entry | One thing a reader can open: a release, a story, a post, a submission |
| Reading | The model's reading of one entry revision: a document plus a judgment |
| Document | The reader-facing content of a reading, in the deployment locale |
| Verdict | The outcome of a source's rule over a reading: discard, timeline, or notify at a tier |
| Output | A notification channel adapter (Discord, Slack) |
| Route | One source feeding one output, with its own tier floor, pacing and expiry |
| Delivery | One entry sent on one route to one output |
| Digest | A piece written on a schedule over a window of listed entries: the daily brief, the weekly report |
| Issue | One digest's piece for one period, published on the site and optionally sent to one output |
| Platform | The infrastructure adapter: stores, queues, secrets, egress, entry points |
| Deployment | The composition file that wires all of the above |

## Flow

```text
cron tick ─► poll(source) ─► source.poll ──propose/revise──► Entry
                              (private state)                  │
                                                               ▼
                                             read(entry) ─► source.read ─► Reading
                                                               │
                                                               ▼
                                                        source.decide ─► Verdict
                                                               │
                                     ┌─────────────────────────┴───────────────┐
                                     ▼                                         ▼
                              reader site (timeline, entry)        deliver(route) ─► Output

browser form / MCP client ─► write boundary ─► source action ─► propose ─► read(entry)

cron tick ─► digest(period) ─► digest.write(listed entries of the window) ─► Issue
                                                                            │
                                                     ┌──────────────────────┴──────────┐
                                                     ▼                                 ▼
                                          reader site (archive, issue)        send ─► Output
```

The engine knows three steps per entry: poll, read, deliver, each on its own queue. Whatever a source does inside its own step (scoring, a relevance pre-check, several model calls) is invisible to the engine. A reader action records and returns; reading and judging happen on the normal read path. A digest is a fourth step on the read queue: once per period it writes one issue from the readings of the entries listed in its window, and sends it once.

## Codebase map

| Module | Owns |
| --- | --- |
| `kernel` | Errors, ids, time, boundary parsing, text and link safety |
| `editorial` | The editorial rubric and the readers' profile that sources judge by, the brief and the definition of an insight they write, and the plain-prose rules they write by |
| `engine` | Vocabulary, contracts, the tick, poll, read, deliver and digest handlers, routing and pacing policy, guarded egress, in-memory reference stores and contract suites |
| `llm` | The model client and provider adapters, mapped from roles (`deep`, `fast`) |
| `locale` | Packs: site copy, labels, writing rules (`zh-CN`, `ja`, `en`) |
| `ui` | Server-rendered layout and components, the shared app icon and fonts |
| `site` | Timeline, entry, digest and status pages; mounts source pages, panels and actions |
| `source-changelog` | Changelog pages and GitHub projects |
| `source-hn` | Hacker News, with its trend board |
| `source-submissions` | Reader submissions: the form and the MCP endpoint |
| `digest` | The digests' writers: what each asks the model, and how its answer becomes an issue |
| `output-discord`, `output-slack` | Notification channels |
| `platforms/memory` | In-process platform for tests and local runs |
| `platforms/cloudflare` | Workers, D1, R2 and Queues |
| `deployments/personal` | The owner's composition, on Cloudflare |

Every source package uses the same layout (factory, config, read, prompt, judgment, decide, facts, poll when it polls, optional pages, actions and offline stand-ins), plus its fixtures and a README.

### Dependency rule

| Package | May import |
| --- | --- |
| `kernel`, `editorial` | nothing |
| `engine` | `kernel` |
| `llm`, `locale`, `ui` | `kernel`, `engine` |
| `source-*` | `kernel`, `engine`, `llm`, `locale`, `ui`, `editorial` |
| `digest` | `kernel`, `engine`, `editorial`, `locale` |
| `output-*` | `kernel`, `engine`, `locale` |
| `site` | `kernel`, `engine`, `locale`, `ui` |
| `platforms/*` | `kernel`, `engine` |
| `deployments/*` | anything |

A source never imports another source, an output, a platform or a deployment; a digest never imports a source, an output, the model client, a platform or a deployment. Lint enforces the table per workspace package, and boundary fixtures verify that forbidden imports fail.

## Invariants

What must remain true:

- **A source is one package.** Changing how one upstream is collected, read or judged touches only its `source-<id>`. The engine never branches on which source an entry came from, and the site shows per-entry data only through generic presentation fields.
- **Sources cannot interfere with each other.** Each poll runs in its own invocation, re-readings are released with a per-source cap, and pacing is per route, so one source or route never holds up another.
- **Every publishing decision is explainable and repeatable.** A verdict stores the rule id, its version and the exact inputs. `decide` is pure, and automatic updates can only promote an entry's outcome, never demote it.
- **Never twice.** A delivery is unique per entry and output; `sent` and `unknown` are final, and an ambiguous send is never retried. The one exception is an operator's re-read with delivery `send`: when an entry already has a `sent` or `unknown` message, it plans one new post marked as an update, once per reading and route. A re-read with `auto` never produces a second message, and no message is ever edited ([design](docs/design.md#re-reading-an-entry)).
- **The store is the source of truth.** Ids are deterministic, so every write is idempotent under at-least-once queues; a queue message is only a wake-up that the tick can rediscover.
- **Core code never names a platform.** A platform implements the stores, `SourceState`, blobs, queues, secrets, egress and entry points once; a second platform is one added folder plus a deployment, and no source writes SQL.
- **A deployment is a short composition file.** Thresholds, watch lists and routes live there and change by commit and deploy; only pause AI and pause notifications are runtime switches.
- **Egress is guarded once, in the engine.** Every request goes through `guardedFetch`, which refuses non-public addresses on every hop.
- **Pages never write; actions pass one write boundary.** A page render gets no model, fetch, secrets or blobs. Every action passes one shared check for origin, media type and body size. An action's own response is served `private, no-store`; a refusal or a failure is a bare `no-store` response.
- **Readers see only program-owned links and locale text.** Model prose is cleaned of URLs and markup before it is stored; reader-facing text comes from a locale pack, a source's term table, or verbatim source content. Code, logs, errors and repository documents are English.
- **The block set is closed.** Documents use only `points` and `discussion`; adding a block is a deliberate change to every renderer.
- **A prompt's version is its hash.** The hash covers the system text, shared text and the response schema, so editing shared text invalidates every reading that used it.
- **No speculative machinery.** No plugin loader, workflow engine, admin UI or configuration database.

## Decisions

Contracts and the reasoning behind them live in [docs/contracts.md](docs/contracts.md) and [docs/design.md](docs/design.md). Update these documents in the same pull request whenever you change a contract or an invariant above.
