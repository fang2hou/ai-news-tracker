# Agent guide

AI News Tracker Next judges AI tooling news from several sources and publishes it to a reader site and chat channels. `ARCHITECTURE.md` is the agreed design: read it before changing a contract, and report a conflict with it instead of resolving it silently.

## Commands

| Command | Does |
| --- | --- |
| `mise install && pnpm install` | Set up the toolchain and dependencies. |
| `mise run test packages/engine` | Tests of one package (any directory under `packages/`, `platforms/` or `deployments/`). |
| `mise run test` | All tests. |
| `mise run lint` | Lint only (type-aware). |
| `mise run typecheck` | Typecheck only. |
| `mise run boundaries` | Import boundary fixtures only. |
| `mise run fix` | Apply lint fixes and format. |
| `mise run serve` | Serve the personal deployment's reader site locally and offline. |
| `mise run check` | Format check, lint, import boundaries, typecheck. Run before every commit. |

Use `pnpm`, never `npm` or `npx`. Call Wrangler as `pnpm --dir deployments/personal exec wrangler`, never a global `wrangler`.

## Engineering Standards

This project follows the shared engineering guidelines: <https://github.com/fang2hou/ai-coding-guidelines/blob/main/PORTAL.md>. Follow the portal's reading recipe for your task before starting. This file and the repository's documents take precedence over the guidelines and remembered summaries.

Project-specific overrides:

- No `prek` hooks and no Cocogitto: `mise run check` and CI are the gates, and commit titles are checked in review.
- `mise run test` does not depend on `mise run check`; run both.

## Directory Layout

| Path | Holds |
| --- | --- |
| `packages/kernel` | Errors, boundary parsing, hashing, clock, logger. |
| `packages/editorial` | The editorial rubric and readers' profile shared by sources: anchor text, score schema, derived relevance and importance. |
| `packages/engine` | Vocabulary, zod schemas for everything stored or queued, source, output and platform contracts, pure policy helpers. |
| `packages/source-<id>` | One source: everything specific to one upstream. |
| `packages/output-<id>` | One notification channel adapter. |
| `packages/llm`, `locale`, `ui`, `site` | Model client, locale packs, shared components and static files, reader pages. |
| `platforms/<name>` | One infrastructure adapter, named `@tracker/platform-<name>`. |
| `deployments/<name>` | One composition, named `@tracker/deployment-<name>`. |
| `tooling/` | Scripts behind the mise tasks, and the import boundary fixtures. |

## Boundaries

Always:

- Keep imports within the dependency table in `ARCHITECTURE.md` (Dependency rule); `mise run check` enforces it from directory names. An unlisted package under `packages/` may not import any workspace package until you add it to both that table and `.oxlintrc.json`.
- Keep relative imports inside their own package.
- Parse everything that crosses a boundary with `parse(schema, value, what)` from `@tracker/kernel`, and throw `AppError` with a code from `ERROR_KINDS`.
- Keep tests offline: no network, no child processes, no reads outside the repository, writes only under `os.tmpdir()`. `mise run test` runs them under Node's permission model.

Never:

- Deploy, create cloud resources, or handle secret values. Commands marked **☁ OWNER CONFIRMS** in a runbook require the owner's confirmation first.
- Add a company name, an internal host, or any email address other than this repository's configured git identity.
- Add co-author or contributor lines to commits.
- Add what nothing uses yet: no plugin loader, registry, workflow engine or empty package.
- Use eslint, prettier or biome.

Ask first:

- Changing a contract or an invariant in `ARCHITECTURE.md`.
- Adding a third-party dependency (pinned once under `catalog:` in `pnpm-workspace.yaml`).
- Changing `.github/workflows/`, `wrangler.jsonc`, or a database migration in `platforms/cloudflare`.

## Language Policy

| Item | Value |
| --- | --- |
| Conversation | Follows the user. |
| Code, comments, logs, errors, commits, repository documents | English. |
| Reader-facing text | One locale per deployment, from a locale pack (`zh-CN`, `ja`, `en`), a source's own term table, or verbatim source content. The `personal` deployment is `zh-CN`. |
| Model output | Written in the deployment's locale. |

Do not infer the UI locale from the conversation language.

## Project Conventions

- Every package is named `@tracker/<directory name>` (prefixed with `platform-` or `deployment-` outside `packages/`) and follows the `package.json`, `tsconfig.json` and `src/` layout in [DEVELOPMENT.md](DEVELOPMENT.md#adding-a-package). Root tooling discovers packages by glob, so adding one changes no root file except `pnpm-lock.yaml`.
- A Worker deployment typechecks `src/worker.ts` alone in `tsconfig.worker.json` through a `typecheck:worker` script.
- Every source package has the same files in `src/`: `index.ts` (factory), `config.ts`, `read.ts`, `prompt.ts`, `judgment.ts`, `decide.ts`, `facts.ts`, `poll.ts` when it polls, optional `pages/` and `actions/`, an optional `offline.ts` with its offline stand-ins, plus `fixtures/` and a `README.md` at the package root.
- TypeScript runs directly on Node: relative imports end in `.ts`.
- Log through the `Logger` you are given.
- Tests use `node:test`, sit beside their code as `<name>.test.ts`, and share one process per package.
- Comments are sparse: only the why at non-obvious logic. Configuration files carry no comments.

## Repository Rules

These rules govern the repository `fang2hou/ai-news-tracker-next` itself, identified by the `origin` remote. A repository built on a copy of this tree keeps its own rules file for its identity, content, pull requests and deployments; nothing in it relaxes a rule below for a change made here. The sections above describe the shared code wherever it lives.

- **Public sources only.** No company names, internal hosts, or any email address other than the identity in this repository's git config.
- **Identity.** Run `git config user.email` before the first commit and stop if it is not the personal address configured for this repository.
- **Pull requests.** Every change goes through one, following [CONTRIBUTING.md](CONTRIBUTING.md): own it until its checks are green, squash-merge it with `gh pr merge --squash --author-email "$(git config user.email)"`, then check the author email of the resulting commit on `main`.
- **No side effects.** No deploys, no cloud resources, no secrets, and no network in tests.

Depth: [DEVELOPMENT.md](DEVELOPMENT.md) for workflow and toolchain, [CONTRIBUTING.md](CONTRIBUTING.md) for pull requests, [ARCHITECTURE.md](ARCHITECTURE.md) for the design and invariants, and each package's `README.md` for its own behavior.
