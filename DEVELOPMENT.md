# Development

This guide covers local setup, commands, coding rules and validation for humans and agents working in this repository. [README.md](README.md) introduces the project; [ARCHITECTURE.md](ARCHITECTURE.md) explains the design.

## Setup

Install the toolchain and workspace dependencies with mise and pnpm:

```bash
mise install
pnpm install
prek install
```

`prek install` puts the Git hooks in the clone's shared `.git/hooks`, so every worktree of the clone uses them. Run `pnpm install` in a new worktree before its first commit: the hooks call the tools in `node_modules`. A branch that predates `prek.toml` cannot commit until you merge `main` into it; `PREK_ALLOW_NO_CONFIG=1 git commit` skips the hooks for that one commit.

| Tool | Purpose | Pinned in |
| --- | --- | --- |
| Node 26 | Runtime; TypeScript runs on it directly, with no build step | `mise.toml`, `package.json` `engines` |
| pnpm 12 | Package manager and workspace | `mise.toml`, `package.json` `packageManager` |
| prek | Git hooks (`prek.toml`) | `mise.toml` |
| Cocogitto | Conventional Commits validation (`cog`, `cog.toml`) | `mise.toml` |
| gitleaks | Secret scan | `mise.toml` |
| TypeScript | Typecheck (`tsc`, no emit) | `pnpm-workspace.yaml` `catalog` |
| oxlint | Type-aware lint and import boundaries | `pnpm-workspace.yaml` `catalog` |
| oxlint-tsgolint | The type-aware backend oxlint runs | root `package.json` (pinned directly, not through the catalog) |
| oxfmt | Formatting (Markdown is not formatted) | `pnpm-workspace.yaml` `catalog` |
| Wrangler | Bundling and deploying the Cloudflare Worker | `deployments/personal/package.json` |

Never use eslint, prettier or biome. Pin third-party versions once under `catalog` in `pnpm-workspace.yaml` and reference them as `catalog:`; `oxlint-tsgolint` in the root `package.json` is the one direct pin.

## Commands

| Command | Does |
| --- | --- |
| `mise run check` | Run format check, type-aware lint, import boundary fixtures, typecheck (including the Worker module against the official Workers types) and the secret scan. |
| `mise run test` | Run all tests offline. |
| `mise run test deployments/personal` | Run tests for one package. |
| `mise run test-changed` | Run the tests of the packages changed against `HEAD` (staged, unstaged and untracked files) and of every package that depends on them. A changed file outside `packages/`, `platforms/` and `deployments/` runs every test, except Markdown. |
| `mise run secrets <from>..<to>` | Scan the commits in a range for secrets. Without a range, `secrets` scans a copy of the files Git tracks or would track, so ignored local files such as `.dev.vars` never fail it. |
| `mise run fix` | Apply lint fixes and format. |
| `mise run serve` | Serve the personal deployment's reader site locally and offline (see [Running the site locally](#running-the-site-locally)). |
| `mise run format-check`, `lint`, `boundaries`, `typecheck`, `secrets` | Run each step of `check` individually. |

`mise tasks` lists every task.

## Workflow

1. Branch from `main`.
2. Make the smallest complete change. Keep each source's changes inside its own package.
3. Run tests for the packages you changed, for example `mise run test packages/source-hn`.
4. Commit with a Conventional Commits message in English. The hooks run `mise run check`, `mise run test-changed` and `cog verify` on the commit, and `mise run test` and a secret scan of the pushed commits before a push (see [Validation](#validation)). Never skip them with `--no-verify`.
5. Push.
6. Open a pull request, get an independent review and merge it as described in [CONTRIBUTING.md](CONTRIBUTING.md).

## Layout

| Path | Holds |
| --- | --- |
| `packages/` | The shared code: `kernel`, `editorial`, `engine`, `llm`, `locale`, `ui`, `site`, and one package per source (`source-<id>`) and per output (`output-<id>`). |
| `platforms/` | Infrastructure adapters: `memory` (in-process, for tests and local runs) and `cloudflare`. |
| `deployments/` | Composition files: `personal`, the Cloudflare deployment. |
| `design/` | The site's FigCraft design file (`site.figcraft`) and its usage guide ([design/README.md](design/README.md)). |
| `tooling/` | The scripts behind `mise run boundaries`, `mise run secrets`, `mise run test` and `mise run test-changed`, and the boundary fixtures. |

The dependency rule in [ARCHITECTURE.md](ARCHITECTURE.md#dependency-rule) defines which packages may import each other, and lint enforces it.

## Adding a package

Name every package `@tracker/<directory name>` (prefixed with `platform-` or `deployment-` outside `packages/`) and include:

- `package.json`: `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }` (plus subpaths such as `./testing` when a package needs them), workspace dependencies as `workspace:*`, third-party versions as `catalog:`.
- `tsconfig.json`: `{ "extends": "../../tsconfig.base.json", "include": ["src"] }`. A Worker deployment excludes `src/worker.ts` from `tsconfig.json` and typechecks it separately in `tsconfig.worker.json` against the official Workers types via a `typecheck:worker` script invoked by `mise run check`.
- `src/`: the code, with each test beside it as `<name>.test.ts`.

A source package also includes the files listed in [AGENTS.md](AGENTS.md#project-conventions), `fixtures/` and a `README.md`. Root tooling discovers packages by glob, so a new package changes no root file except `pnpm-lock.yaml`. An unlisted package under `packages/` may not import any workspace package until you add it to both the dependency table and `.oxlintrc.json`.

## Coding standards

- TypeScript runs directly on Node: use erasable syntax only (no enums, namespaces or parameter properties), which `erasableSyntaxOnly` in `tsconfig.base.json` enforces. End relative imports in `.ts`: the typecheck also accepts a `.js` specifier, but Node runs the `.ts` files with no build step, so such an import fails when the code runs, in tests included.
- Parse everything that crosses a boundary with `parse(schema, value, what)` from `@tracker/kernel`. Throw `AppError` with a code from `ERROR_KINDS`; the code determines the error kind (`retryable`, `permanent`, `ambiguous`).
- Log through the `Logger` you are given, never `console`.
- Comments are sparse: only the why at non-obvious logic. Configuration files carry no comments.
- Do not add what nothing uses yet.

## Testing

- Tests use `node:test` and sit beside their code as `<name>.test.ts`.
- `mise run test` runs each package's test files in one process (`--test-isolation=none`) under Node's permission model: reads only inside the repository, writes only under a temporary directory in `os.tmpdir()`, no child processes and no network requests.
- `tooling/boundary-fixtures` holds imports that must fail lint and imports that must pass; `mise run boundaries` checks both.
- The engine ships in-memory reference stores (`@tracker/engine/memory`) and the contract suites every platform's stores must pass (`@tracker/engine/testing`). The end-to-end test in `deployments/personal` runs the whole flow on the memory platform with an offline model and a fake output.

## Running the site locally

`mise run serve` runs the personal deployment's reader site offline at <http://127.0.0.1:8787/> on the memory platform, serving static assets with the same rules as the Worker. It needs no account, network or secrets.

| Variable | Effect |
| --- | --- |
| `LOCALE` | Language of the demo content: `ja` (default), `zh-CN` or `en`. |
| `SEED=offline` | Run the pipeline once over the saved fixtures with the offline model instead of writing the demo content. |
| `PORT` | Port to listen on (default `8787`). |

## Validation

`mise run check` and `mise run test` are the validation entry points, and `test` does not depend on `check`: the pre-commit hook and CI's `Verify` run both, and a failed check does not stop the tests ([ADR-0004](docs/adr/0004-quality-gates.md)).

| Gate | Runs |
| --- | --- |
| pre-commit hook | `mise run check`, then `mise run test-changed`. |
| commit-msg hook | `cog verify --ignore-merge-commits` on the message. Merge commits pass, since branches are updated by merging `main`. |
| pre-push hook | `mise run test`, and `mise run secrets` over the commits being pushed (for the first ref only, when one push updates several). |
| CI `Verify` (`.github/workflows/ci.yml`) | `mise run check`, `mise run test` and `wrangler deploy --dry-run` without Cloudflare credentials, on every pull request and push to `main`. |
| CI `Validate commit history` (`.github/workflows/ci.yml`) | `cog check` over the full history, merge commits ignored (`cog.toml`), and `mise run secrets` over the pull request's commits (or the pushed commits on `main`). |
| CI `Validate PR title` (`.github/workflows/pr-title.yml`) | `cog verify` on the pull request title, which becomes the squashed commit on `main`. It runs outside the checkout, where `cog verify` needs no Git identity. |

`.github/actions/verify` holds the steps of `Verify`, which the deploy workflow runs again before it deploys.

## Deployment

Merging to `main` deploys the `personal` deployment to Cloudflare through GitHub Actions (`.github/workflows/deploy.yml`). A manual run of that workflow takes a `mode`: `deploy` (the default) deploys again, and only on `main`; `preview` uploads a version from the chosen branch without deploying it. See [deployments/personal/README.md](deployments/personal/README.md) for the runbook, secrets and rollback steps. Every step there that changes the Cloudflare account or repository settings requires the owner's confirmation.
