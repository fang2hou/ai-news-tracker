# Development

How to change the code in this repository, for humans and agents alike. [README.md](README.md) introduces the project; [ARCHITECTURE.md](ARCHITECTURE.md) explains the design.

## Setup

All tools are managed by mise and pnpm:

```bash
mise install
pnpm install
```

| Tool | Purpose | Pinned in |
| --- | --- | --- |
| Node 26 | Runtime; TypeScript runs on it directly, with no build step | `mise.toml`, `package.json` `engines` |
| pnpm 12 | Package manager and workspace | `mise.toml`, `package.json` `packageManager` |
| TypeScript | Typecheck (`tsc`, no emit) | `pnpm-workspace.yaml` `catalog` |
| oxlint, oxlint-tsgolint | Type-aware lint and import boundaries | `pnpm-workspace.yaml` `catalog`, root `package.json` |
| oxfmt | Formatting (Markdown is not formatted) | `pnpm-workspace.yaml` `catalog` |
| Wrangler | Bundling and deploying the Cloudflare Worker | `deployments/personal/package.json` |

Never use eslint, prettier or biome. Third-party versions are pinned once in the `catalog` of `pnpm-workspace.yaml` and referenced as `catalog:`.

## Commands

| Command | Does |
| --- | --- |
| `mise run check` | Format check, lint (type-aware), import boundary fixtures, typecheck (the Worker module against the official Workers types too). What CI runs first. |
| `mise run test` | All tests, offline. |
| `mise run test deployments/personal` | The tests of one package. |
| `mise run fix` | Apply lint fixes and format. |
| `mise run serve` | Serve the personal deployment's reader site locally and offline (see below). |
| `mise run format-check`, `lint`, `boundaries`, `typecheck` | The parts of `check`, one at a time. |

`mise tasks` lists every task.

## Workflow

1. Branch from `main`.
2. Make the smallest complete change. Keep each source's changes inside its own package.
3. Run the tests of the packages you touched, for example `mise run test packages/source-hn`.
4. Run `mise run check` and `mise run test`. Both must pass.
5. Commit with a Conventional Commits message in English.
6. Open a pull request as described in [CONTRIBUTING.md](CONTRIBUTING.md).

## Layout

| Path | Holds |
| --- | --- |
| `packages/` | The shared code: `kernel`, `editorial`, `engine`, `llm`, `locale`, `ui`, `site`, and one package per source (`source-<id>`) and per output (`output-<id>`). |
| `platforms/` | Infrastructure adapters: `memory` (in-process, for tests and local runs) and `cloudflare`. |
| `deployments/` | Composition files: `personal`, the Cloudflare deployment. |
| `tooling/` | The scripts behind `mise run boundaries` and `mise run test`, and the boundary fixtures. |

Which package may import which is fixed by the dependency rule in [ARCHITECTURE.md](ARCHITECTURE.md#dependency-rule), and lint enforces it.

## Adding a package

Every package is `@tracker/<directory name>`, with the `platform-` or `deployment-` prefix outside `packages/`, and has:

- `package.json`: `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }` (plus subpaths such as `./testing` when a package needs them), workspace dependencies as `workspace:*`, third-party versions as `catalog:`.
- `tsconfig.json`: `{ "extends": "../../tsconfig.base.json", "include": ["src"] }`. A deployment that runs as a Worker excludes `src/worker.ts` there and typechecks it alone in `tsconfig.worker.json` against the official Workers types, through a `typecheck:worker` script that `mise run check` runs.
- `src/`: the code, with each test beside it as `<name>.test.ts`.

A source package also has the files listed in [AGENTS.md](AGENTS.md#project-conventions), its `fixtures/` and a `README.md`. Root tooling discovers packages by glob, so a new package changes no root file except `pnpm-lock.yaml`. A package under `packages/` with a name the dependency table does not list may import no workspace package until the table and `.oxlintrc.json` list it.

## Coding standards

- TypeScript runs directly on Node: erasable syntax only (no enums, namespaces or parameter properties) and relative imports that end in `.ts`. The compiler options in `tsconfig.base.json` enforce both.
- Parse everything that crosses a boundary with `parse(schema, value, what)` from `@tracker/kernel`. Throw `AppError` with a code from `ERROR_KINDS`; the code fixes the kind (`retryable`, `permanent`, `ambiguous`).
- Log through the `Logger` you are given, never `console`.
- Comments are sparse: only the why at non-obvious logic. Configuration files carry no comments.
- Do not add what nothing uses yet.

## Testing

- Tests use `node:test` and sit beside their code as `<name>.test.ts`.
- `mise run test` runs each package's test files in one process (`--test-isolation=none`) under Node's permission model: reads only inside the repository, writes only under a temporary `os.tmpdir()`, no child processes. Tests also make no network requests.
- `tooling/boundary-fixtures` holds imports that must fail lint and imports that must pass; `mise run boundaries` checks both.
- The engine ships in-memory reference stores (`@tracker/engine/memory`) and the contract suites every platform's stores must pass (`@tracker/engine/testing`). The end-to-end test in `deployments/personal` runs the whole flow on the memory platform with an offline model and a fake output.

## Running the site locally

`mise run serve` serves the personal deployment's reader site at <http://127.0.0.1:8787/>, offline, on the memory platform, with the static assets served as the Worker would. It needs no account, network or secrets.

| Variable | Effect |
| --- | --- |
| `LOCALE` | Language of the demo content: `ja` (default), `zh-CN` or `en`. |
| `SEED=offline` | Run the pipeline once over the saved fixtures with the offline model, instead of writing the demo content. |
| `PORT` | Port to listen on (default `8787`). |

## Validation

`mise run check` and `mise run test` are the validation entry points. CI (`.github/workflows/ci.yml`) runs the same two commands on every pull request and push to `main`, then bundles the Worker with `wrangler deploy --dry-run`, with no Cloudflare credentials.

## Deployment

Merging to `main` deploys the `personal` deployment to Cloudflare through GitHub Actions; a preview version is uploaded only from a manual run. The runbook, the secrets and the rollback steps are in [deployments/personal/README.md](deployments/personal/README.md). Every step there that changes the Cloudflare account or the repository settings needs the owner's confirmation.
