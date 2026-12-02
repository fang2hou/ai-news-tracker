# Agent guide

`ARCHITECTURE.md` is the agreed design. Read it before changing a contract, and report a conflict with it instead of resolving it silently.

## Where things go

| Path | Holds |
| --- | --- |
| `packages/kernel` | Errors, boundary parsing, hashing, clock, logger. Imports no workspace package. |
| `packages/editorial` | The editorial rubric and the readers' profile that more than one source judges by: anchor text, score schema, the derived relevance and importance. Imports no workspace package. |
| `packages/engine` | Vocabulary, zod schemas for everything stored or queued, source, output and platform contracts, pure policy helpers. |
| `packages/source-<id>` | One source: everything specific to one upstream. |
| `packages/output-<id>` | One notification channel adapter. |
| `packages/llm`, `locale`, `ui`, `site` | Model client, locale packs, shared components, reader pages. |
| `platforms/<name>` | One infrastructure adapter, named `@tracker/platform-<name>`. |
| `deployments/<name>` | One composition file, named `@tracker/deployment-<name>`. |
| `tooling/` | Scripts behind the mise tasks, and the import boundary fixtures. |

Every package is `@tracker/<directory name>` (with the `platform-` or `deployment-` prefix outside `packages/`) and has:

- `package.json`: `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, workspace dependencies as `workspace:*`, third-party versions as `catalog:` (pinned once in `pnpm-workspace.yaml`).
- `tsconfig.json`: `{ "extends": "../../tsconfig.base.json", "include": ["src"] }`.
  A deployment that runs as a Worker excludes its Worker module (`src/worker.ts`) there and typechecks it alone in `tsconfig.worker.json` against the official Workers types, through a `typecheck:worker` script that `mise run check` runs.
- `src/`: code, with each test beside it as `<name>.test.ts`.

Every source package has the same files in `src/`: `index.ts` (factory), `config.ts`, `read.ts`, `prompt.ts`, `judgment.ts`, `decide.ts`, `facts.ts`, `poll.ts` when it polls, optional `pages/` and `actions/`, an optional `offline.ts` with the source's offline stand-ins, plus `fixtures/` and a `README.md` at the package root.

## Dependency rule

| Package | May import |
| --- | --- |
| `kernel`, `editorial` | nothing |
| `engine` | `kernel` |
| `llm`, `locale`, `ui` | `kernel`, `engine` |
| `source-*` | `kernel`, `engine`, `llm`, `locale`, `ui`, `editorial` |
| `output-*` | `kernel`, `engine`, `locale` |
| `site` | `kernel`, `engine`, `locale`, `ui` |
| `platforms/*` | `kernel`, `engine` |
| `deployments/*` | anything |

Lint enforces the table from directory names, so a new `packages/source-x` is covered with no rule edit. A package under `packages/` with a name the table does not list may import no workspace package until the table and `.oxlintrc.json` say otherwise. Relative imports stay inside their own package. `tooling/boundary-fixtures` holds imports that must fail lint and imports that must pass; `mise run boundaries` checks both.

## Commands

| Command | Does |
| --- | --- |
| `mise install && pnpm install` | Set up the toolchain and dependencies. |
| `mise run check` | Format check, lint (type-aware), import boundary fixtures, typecheck. |
| `mise run test` | All tests. `mise run test packages/engine` runs one package. |
| `mise run fix` | Apply lint fixes and format. |

Root tooling discovers packages by glob. Adding a package changes no root file except `pnpm-lock.yaml`.

## Code

- TypeScript runs directly on Node: erasable syntax only (no enums, namespaces or parameter properties), relative imports end in `.ts`.
- Parse everything that crosses a boundary with `parse(schema, value, what)` from `@tracker/kernel`. Throw `AppError` with a code from `ERROR_KINDS`; the code fixes the kind (`retryable`, `permanent`, `ambiguous`).
- Log through the `Logger` you are given, never `console`.
- Tests use `node:test`. They run with no network, no child processes, no reads outside the repository, and writes only under `os.tmpdir()`. Each package's test files share one process.
- Comments are sparse: only the why at non-obvious logic. Configuration files carry no comments.
- Do not add what nothing uses yet: no plugin loader, registry, workflow engine or empty package.
- Tools: mise, pnpm, oxlint, oxfmt, `node --test`. Never eslint, prettier or biome.

## Rules

These rules govern the repository `fang2hou/ai-news-tracker-next` itself: its commits, pull requests and content. The `origin` remote tells which repository a checkout is. A repository that builds on a copy of this tree keeps its own rules file for its own identity, content, pull requests and deployments; nothing in it relaxes a rule below for a change made here. The sections above (layout, dependency rule, commands, code) describe the shared code wherever it lives.

- **Public sources only.** No company names, internal hosts, or any email address other than the identity in this repository's git config.
- **Identity.** Run `git config user.email` before the first commit and stop if it is not the personal address configured for this repository. No co-author or contributor lines.
- **Pull requests.** Every change goes through one, with a Conventional Commits title in English. Own it until its checks are green, squash-merge it with `gh pr merge --squash --author-email "$(git config user.email)"`, then check the author email of the resulting commit on `main`.
- **No side effects.** No deploys, no cloud resources, no secrets, and no network in tests.
