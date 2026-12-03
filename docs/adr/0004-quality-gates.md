# ADR-0004: Quality gates: prek hooks, CI and an independent review

- **Status**: accepted
- **Date**: 2026-12-03

## Context

Until this decision the repository had no Git hooks and no commit validator. `AGENTS.md` said so explicitly: `mise run check`, CI and the independent review were the gates, and the review checked the pull request title by eye. Three gaps followed from that:

- Whether `mise run check` ran before a commit depended on the author, human or agent, remembering to run it.
- Nothing validated commit messages or pull request titles. Pull requests are squash-merged, so the title becomes the commit on `main`, and the review was the only check on its format.
- Nothing scanned for secrets. A scan of the tree found four test strings that looked like real keys. They were fake, and were replaced with obviously fake values before this change.

The shared guidelines make prek the hook framework (`toolchain/quality-gates`), Cocogitto the Conventional Commits validator locally and in CI (`toolchain/git`), and secret scanning part of the default check set. They also want local and CI checks to be the same commands, and pre-commit checks fast enough to run on every commit.

Two project facts shape how those rules apply here:

- Branches already pushed are updated by merging `main` into them, never by force-pushing. Merge commits therefore reach the commit-msg hook and the commit history.
- The full test suite takes about 20 seconds, and an edit to one source package affects only that package and the deployment that composes it.

## Decision

The gates are the prek hooks, CI and the independent review, each with its own share of the work:

| Gate | Runs | Catches |
| --- | --- | --- |
| pre-commit hook | `mise run check` (format, lint, import boundaries, typecheck, gitleaks over the files Git tracks or would track), then `mise run test-changed` | Broken code and secrets before they become a commit |
| commit-msg hook | `cog verify --ignore-merge-commits` | A message that is not a Conventional Commit |
| pre-push hook | `mise run test`; gitleaks over the commits being pushed for one ref (prek passes the first ref of a push) | A failure in a package the commit did not touch; a secret in a commit made with `--no-verify`, before it is published |
| CI `Verify` | `mise run check`, `mise run test`, `wrangler deploy --dry-run` | Anything a skipped or bypassed hook let through |
| CI `Validate commit history` | `cog check`, merge commits ignored (`cog.toml`); gitleaks over the pull request's commits | A message or a secret in any commit of the pull request, including a secret added and removed again, from a contributor without the hooks |
| CI `Validate PR title` | `cog verify` on the title | A title that would become an invalid commit on `main` |
| Independent review | The diff and the repository, fresh | What no tool checks: behavior, scope, and whether the title's type, scope and `!` describe the change |

prek, Cocogitto and gitleaks are pinned to exact versions in `mise.toml`, the single source of tool versions. The tree scan is a step of `mise run check`, so the hook and CI run the same scan. It scans a copy of the files Git tracks or would track, because gitleaks reads ignored files too and a local `.dev.vars` or `.env.local` would otherwise fail every commit. The same task given a range (`mise run secrets <from>..<to>`) scans commits; history before this decision is not scanned, since it still holds the fake values replaced just before it.

`mise run test` does not depend on `mise run check`. The pre-commit hook and CI's `Verify` run both, and a failing check does not stop the tests: prek runs every hook of a stage even after one fails, and CI's `Verify` runs the tests after a failed check step. One run reports both results, so an author fixes lint and tests together instead of one after the other.

`mise run test-changed` tests the packages changed against `HEAD` and every workspace package that depends on them, read from the `workspace:` dependencies in each `package.json`. Any changed file outside `packages/`, `platforms/` and `deployments/`, except Markdown, runs every test, because root configuration and tooling affect every package.

## Alternatives Considered

### Keep the previous gates: CI and review only

- Pros: no hook to install; nothing slows a commit.
- Cons: a broken commit is found minutes later in CI instead of seconds before it exists; commit format and secrets are checked only by a reviewer reading; it departs from the guidelines without a reason specific to this project.
- Why not chosen: the gaps above are real, and the hooks cost seconds.

### Run every test in the pre-commit hook

- Pros: no commit ever exists with a failing test anywhere.
- Cons: about 20 seconds added to every commit, including commits that touch one source package; the guidelines ask for pre-commit checks fast enough for every commit.
- Why not chosen: testing the changed packages and their dependents catches the failures a commit can cause directly, and the full suite still runs before every push and in CI.

### Chain `test` after `check`, as the guidelines show

- Pros: tests never run on code that fails lint or typecheck; CI could call one task.
- Cons: every test run waits for the full check, and a lint failure hides whether the tests pass, so an author fixes the two one after the other.
- Why not chosen: the gates already run both commands, so chaining adds nothing to what reaches `main` and only lengthens the feedback loop. This is a recorded deviation from `toolchain/quality-gates`.

### A secret scan only in the hook, or only in CI

- Pros: one fewer step in the other place.
- Cons: the hook can be bypassed, and CI alone finds a secret only after it has been pushed to a public repository.
- Why not chosen: the scan is fast (about a second for the tree, most of it copying the files), and running it inside `mise run check` keeps the hook and CI identical.

## Consequences

- A commit that fails format, lint, boundaries, types, the secret scan or the tests of the packages it changes is refused before it exists. Measured: about 9 seconds for a commit to one source package, and about 22 seconds when a root file changes. The full tests before a push take about 20 seconds.
- Every clone runs `prek install` once. The hooks live in the clone's shared `.git/hooks`, so every worktree uses them, and a branch without `prek.toml` cannot commit until `main` is merged into it.
- `git commit --no-verify` still bypasses the commit hooks. The pre-push hook scans the pushed commits of one ref for secrets, and CI repeats each check over the tree and over the pull request's commits, including merge commits, so a bypass fails before it reaches `main`. A secret can still be published before CI sees it by `git push --no-verify`, from a clone without the hooks, or in a second ref of a push that updates several, since prek hands the hook only the first.
- The independent review no longer checks title format, only whether the title is accurate.
- `Validate commit history` reads the whole history on every pull request; one invalid commit on `main` would fail every pull request until it is fixed. `main` has been clean since the first commit.
- `Validate PR title` runs `cog verify` outside the checkout: inside a Git repository Cocogitto resolves a Git identity even though it creates no commit, and the repository may not carry any email address other than its own.

## Review Triggers

- The full test suite grows past about a minute, or the pre-commit hook regularly takes more than about 15 seconds.
- Pull requests are no longer squash-merged, which makes every commit message, not only the title, part of `main`.
- prek, Cocogitto or gitleaks is deprecated, or the guidelines replace one of them.
- Branches start being rebased instead of merged, so merge commits no longer need to pass the commit-msg hook.
