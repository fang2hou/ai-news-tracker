# Contributing

How a change lands in this repository. Setup and commands are in [DEVELOPMENT.md](DEVELOPMENT.md); rules for agents are in [AGENTS.md](AGENTS.md).

## Ground rules

- Make the smallest complete change that solves the requirement, and keep unrelated cleanup out of it.
- Keep a source's change inside its own package. A change to a contract or invariant in [ARCHITECTURE.md](ARCHITECTURE.md) updates that document in the same pull request.
- Add no third-party dependency without a reason in the pull request; pin it once in the `catalog` of `pnpm-workspace.yaml`.
- Use public sources only: no company names, internal hosts, or email addresses other than this repository's git identity.

## Pull request workflow

1. Check that `git config user.email` is the personal address configured for this repository. Stop if it is not.
2. Branch from `main`.
3. Implement the change, then run `mise run check` and `mise run test` until both pass.
4. Commit with a Conventional Commits message in English. Add no co-author or contributor lines.
5. Open a pull request whose title follows Conventional Commits in English (`<type>(<scope>): <subject>`), and fill in the [pull request template](.github/pull_request_template.md).
6. Own the pull request until every CI check is green.
7. Squash-merge it with `gh pr merge --squash --author-email "$(git config user.email)"`. The title becomes the commit message on `main`.
8. Check the author email of the resulting commit on `main`.

Merging to `main` deploys the `personal` deployment, so merge only with the owner's agreement.

## Required checks

The `Verify` job in `.github/workflows/ci.yml` runs on every pull request and must pass:

- `mise run check`: format check, lint, import boundaries, typecheck.
- `mise run test`: every test, offline.
- `wrangler deploy --dry-run`: the Worker bundles, with no Cloudflare credentials.

No pull request job uses a Cloudflare secret, and no preview is uploaded for a pull request.

## Commit conventions

Conventional Commits, in English, with a scope when it helps:

```text
feat(output-slack): add a Slack output with an injectable transport
refactor(ui): serve the shared app icon and fonts from the ui package
docs: align the project documents with the code
```

No hook or CI job validates commit messages; review checks the pull request title, which becomes the squashed commit.

## Pull request descriptions

Every description covers, in the template's sections:

- **What**: the purpose of the change.
- **Why**: the context or background that motivated it.
- **Impact**: what it changes for the deployments, the stored data, or other packages.
- **Risks**: known gaps, what was not verified, and what could go wrong.
- **Verification**: the commands run and their results, and anything checked by hand.

Keep `.github/pull_request_template.md` in sync with this list.

## Review expectations

Review checks:

- that the requested behavior is implemented and tested offline;
- that nothing outside the request changed: files, dependencies or scope;
- that the change keeps the dependency rule and the invariants in [ARCHITECTURE.md](ARCHITECTURE.md);
- that no secret, company name or internal host was added.
