# Contributing

This guide covers the steps and requirements for landing a change in this repository. Setup and commands are in [DEVELOPMENT.md](DEVELOPMENT.md); agent rules are in [AGENTS.md](AGENTS.md).

## Ground rules

- Make the smallest complete change that solves the requirement, and keep unrelated cleanup out of it.
- Keep each source's changes inside its own package. Update [ARCHITECTURE.md](ARCHITECTURE.md) in the same pull request whenever you change a contract or invariant.
- Do not add a third-party dependency without stating the reason in the pull request; pin it once under `catalog` in `pnpm-workspace.yaml`.
- Use public sources only: no company names, internal hosts, or email addresses other than this repository's git identity.

## Pull request workflow

1. Check that `git config user.email` is the personal address configured for this repository. Stop if it is not.
2. Branch from `main`.
3. Implement the change, then run `mise run check` and `mise run test` until both pass.
4. Commit with a Conventional Commits message in English. Do not add co-author or contributor lines.
5. Open a pull request whose title follows Conventional Commits in English (`<type>(<scope>): <subject>`), and fill in the [pull request template](.github/pull_request_template.md).
6. Own the pull request until every CI check is green.
7. Squash-merge it with `gh pr merge --squash --author-email "$(git config user.email)"`. The title becomes the commit message on `main`.
8. Check the author email of the resulting commit on `main`.

Merging to `main` deploys the `personal` deployment, so merge only with the owner's agreement.

## Required checks

The `Verify` job in `.github/workflows/ci.yml` runs on every pull request and must pass:

- `mise run check`: format check, lint, import boundaries, typecheck.
- `mise run test`: every test, offline.
- `wrangler deploy --dry-run`: Worker bundle check without Cloudflare credentials.

Pull request jobs run without Cloudflare secrets and never upload a preview.

## Commit conventions

Write commit messages in English using Conventional Commits, with a scope when it helps:

```text
feat(output-slack): add a Slack output with an injectable transport
refactor(ui): serve the shared app icon and fonts from the ui package
docs: align the project documents with the code
```

No hook or CI job validates commit messages; review checks the pull request title, which becomes the squashed commit.

## Pull request descriptions

Fill in every section of the pull request template:

- **What**: purpose of the change.
- **Why**: context or background behind it.
- **Impact**: affected deployments, stored data, or other packages.
- **Risks**: known gaps, what was not verified, and what could go wrong.
- **Verification**: commands run, their results, and any manual checks.

Keep `.github/pull_request_template.md` in sync with this list.

## Review expectations

Review checks that each pull request:

- Implements the requested behavior and tests it offline
- Leaves unrelated files, dependencies and scope untouched
- Preserves the dependency rule and invariants in [ARCHITECTURE.md](ARCHITECTURE.md)
- Introduces no secrets, company names or internal hosts
