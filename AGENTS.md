# Agent guide

AI News Tracker judges AI tooling news from several sources and publishes it to a reader site and chat channels. Read [ARCHITECTURE.md](ARCHITECTURE.md) at the start of a session; it links to the detailed contracts and design in `docs/`. Report any conflict with them instead of resolving it silently.

## Commands

| Command | Does |
| --- | --- |
| `mise install && pnpm install && prek install` | Set up the toolchain, the dependencies and the Git hooks. |
| `mise run test packages/engine` | Tests of one package (any directory under `packages/`, `platforms/` or `deployments/`). |
| `mise run test` | All tests. |
| `mise run test-changed` | Tests of the changed packages and every package that depends on them; all tests when a file outside the packages changed, other than Markdown. |
| `mise run lint` | Lint only (type-aware). |
| `mise run typecheck` | Typecheck only. |
| `mise run boundaries` | Import boundary fixtures only. |
| `mise run secrets` | Secret scan only (gitleaks) of the files Git tracks or would track; `mise run secrets <from>..<to>` scans the commits in a range. |
| `mise run fix` | Apply lint fixes and format. |
| `mise run serve` | Serve the personal deployment's reader site locally and offline. |
| `mise run reread -- <entry>...` | Re-read production entries of the personal deployment (**☁ OWNER CONFIRMS** unless `--check`); see its runbook. |
| `mise run check` | Format check, lint, import boundaries, typecheck, secret scan. The pre-commit hook runs it. |

Use `pnpm`, never `npm` or `npx`, and never eslint, prettier or biome. Call Wrangler as `pnpm --dir deployments/personal exec wrangler`; `pnpm --dir deployments/personal exec wrangler deploy --dry-run --outdir "$TMPDIR/worker"` bundles the Worker as CI does.

## Engineering Standards

This project follows the shared engineering guidelines: <https://github.com/fang2hou/ai-coding-guidelines/blob/main/PORTAL.md>. Follow the portal's reading recipe for your task before starting. This file and the repository's documents take precedence over the guidelines and remembered summaries.

Project-specific overrides:

- `mise run test` does not depend on `mise run check`; the pre-commit hook and CI's `Verify` run both ([ADR-0004](docs/adr/0004-quality-gates.md)).
- The quality gates are the prek hooks, CI and the independent review ([ADR-0004](docs/adr/0004-quality-gates.md)). Never bypass a hook with `--no-verify`.
- Record a decision that departs from the guidelines as an ADR in [docs/adr/](docs/adr/).

## Directory Layout

| Path | Holds |
| --- | --- |
| `packages/kernel` | Errors, boundary parsing, hashing, clock, logger. |
| `packages/editorial` | The editorial rubric, readers' profile, brief, insight definition and plain-prose rules shared by sources: anchor text, score schema, derived relevance and importance. |
| `packages/engine` | Vocabulary, zod schemas for everything stored or queued, source, output and platform contracts, pure policy helpers. |
| `packages/source-<id>` | One source: everything specific to one upstream. |
| `packages/output-<id>` | One notification channel adapter. |
| `packages/llm`, `locale`, `ui`, `site` | Model client, locale packs, shared components and static files, reader pages. |
| `platforms/<name>` | One infrastructure adapter, named `@tracker/platform-<name>`. |
| `deployments/<name>` | One composition, named `@tracker/deployment-<name>`. |
| `design/` | The site's FigCraft design file (`site.figcraft`) and its README. |
| `tooling/` | Scripts behind the mise tasks, and the import boundary fixtures. |

## Boundaries

Always:

- Run `git config user.email` before the first commit and stop if it is not the personal address configured for this repository.
- Keep imports within the [dependency rule](ARCHITECTURE.md#dependency-rule); `mise run check` enforces it. An unlisted package under `packages/` may not import any workspace package until you add it to both that table and `.oxlintrc.json`.
- Parse everything that crosses a boundary with `parse(schema, value, what)` from `@tracker/kernel`, and throw `AppError` with a code from `ERROR_KINDS`.
- Keep tests offline: no network, no child processes, no reads outside the repository, writes only under `os.tmpdir()`. `mise run test` enforces this with Node's permission model.
- Preview UI changes in [design/site.figcraft](design/site.figcraft) (see [design/README.md](design/README.md)):
  - **Applies to**: changes to page or component layout, spacing, typography, colour, or new components under `packages/ui/src/`, `packages/site/src/pages/`, `packages/source-changelog/src/panel.ts`, `packages/source-hn/src/pages/`, `packages/source-submissions/src/pages/`, or any source package's pages or panels.
  - **Exempt**: copy-only changes, or fixes that restore the layout `design/site.figcraft` already shows. State which exemption applies in the pull request description.
  - **Before writing UI code**: update `design/site.figcraft` with new or changed frames at `1440 px` and `390 px`, export the changed frames outside the repository, and ask the owner to approve the preview (approval is required before code for any new page or new component). Record approval in the pull request description as `Design preview approved: <frame names> (<YYYY-MM-DD>)`; without that line (or a stated exemption), the pull request is not ready to merge.
  - **Pull requests and review**: never commit exported PNGs. List the changed frame names in the pull request description so the reviewer can export them with the command in [design/README.md](design/README.md), and describe every change to `design/site.figcraft` in words (pages, frames, and what changed) since its diff is binary.
  - **Done when**: the `design/site.figcraft` update is in the same pull request as the code (or an earlier merged one), the changed frames match the implemented pages by eye at `1440 px` and `390 px`, and the pull request description carries the frame list, change summary, and approval line.
- Land every change through a pull request ([CONTRIBUTING.md](CONTRIBUTING.md)): get green CI and a blind review by a reviewer other than the author (preferably another model family or harness; name a same-family reviewer under Verification), squash-merge with `gh pr merge --squash --author-email "$(git config user.email)"`, and verify the commit's author email on `main`.

Never:

- Run `wrangler deploy`, `wrangler versions upload` or `wrangler secret` yourself, or read, print or store a secret value. Production changes only through CI: on merge to `main`, or on a manual workflow run with `mode=deploy` on `main`, which is **☁ OWNER CONFIRMS**.
- Add a company name, an internal host, or any email address other than this repository's git identity.
- Add co-author or contributor lines to commits.
- Add what nothing uses yet: no plugin loader, registry, workflow engine or empty package.

Ask the owner first:

- Any step marked **☁ OWNER CONFIRMS** in a runbook, including one carried out by merging a pull request: it deletes or changes Cloudflare resources, production data, secrets, the schedule or repository settings.
- Merging a pull request that adds a database migration in `platforms/cloudflare` (the merge deploys it, and migrations never roll back), or that removes a source or its route from a deployment.
- Changing the dependency rule or an invariant in [ARCHITECTURE.md](ARCHITECTURE.md#invariants).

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
- Keep relative imports inside their own package, ending in `.ts`.
- Log through the `Logger` you are given.
- Tests use `node:test`, sit beside their code as `<name>.test.ts`, and share one process per package.
- Comments are sparse: only the why at non-obvious logic. Configuration files carry no comments.
- These rules are for `fang2hou/ai-news-tracker` (the `origin` remote). A copy of this tree keeps its own rules file for its identity, content, pull requests and deployments.

Depth: [DEVELOPMENT.md](DEVELOPMENT.md) for workflow and toolchain, [CONTRIBUTING.md](CONTRIBUTING.md) for pull requests and review, [ARCHITECTURE.md](ARCHITECTURE.md) for the design and invariants, [docs/](docs/) for contracts, design and capability status, and each package's `README.md` for its own behavior.
