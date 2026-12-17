# Contributing

This guide covers the steps and requirements for landing a change in this repository. Setup and commands are in [DEVELOPMENT.md](DEVELOPMENT.md); agent rules are in [AGENTS.md](AGENTS.md).

## Ground rules

- Make the smallest complete change that solves the requirement, and keep unrelated cleanup out of it.
- Keep each source's changes inside its own package. Update [ARCHITECTURE.md](ARCHITECTURE.md) or [docs/](docs/) in the same pull request whenever you change a contract or invariant.
- Follow the [UI design preview rule](#ui-design-previews) and [design/README.md](design/README.md) whenever a pull request changes page layouts, shared UI components, or `design/site.figcraft`.
- Do not add a third-party dependency without stating the reason in the pull request; pin it once under `catalog` in `pnpm-workspace.yaml`.
- Use public sources only: no company names, internal hosts, or email addresses other than this repository's git identity.

## Pull request workflow

1. Check that `git config user.email` is the personal address configured for this repository. Stop if it is not.
2. Branch from `main`.
3. Implement the change. Install the hooks once per clone with `prek install`; they run `mise run check` and the tests of the changed packages on every commit, and `mise run test` before every push. Never bypass them with `--no-verify`.
4. Commit with a Conventional Commits message in English; the commit-msg hook rejects any other. Do not add co-author or contributor lines.
5. Open a pull request whose title follows Conventional Commits in English (`<type>(<scope>): <subject>`), and fill in the [pull request template](.github/pull_request_template.md).
6. Own the pull request until every CI check is green.
7. Get an independent review from a reviewer other than the author, preferably from another model family or harness (see [Independent review](#independent-review)), and resolve every finding.
8. Squash-merge the pull request with `gh pr merge --squash --author-email "$(git config user.email)"`. Its title becomes the commit message on `main`.
9. Check the author email of the resulting commit on `main`.

Merging to `main` deploys the `personal` deployment. Before merging, check the **Ask the owner first** list in [AGENTS.md](AGENTS.md#boundaries): a database migration, a change to the dependency rule or an invariant, removing a source or its route, and any change a runbook marks **☁ OWNER CONFIRMS** (such as pausing AI or notifications, or stopping the schedule in [deployments/personal/README.md](deployments/personal/README.md#rolling-back-and-deleting)) wait for the owner. Every other pull request merges once steps 6 and 7 are done.

## UI design previews

Visual changes are previewed in [design/site.figcraft](design/site.figcraft) before implementation (opening, editing and export commands live in [design/README.md](design/README.md)):

- **Applies to**: layout, spacing, typography, colour, or new-component changes under `packages/ui/src/`, `packages/site/src/pages/`, `packages/source-changelog/src/panel.ts`, `packages/source-hn/src/pages/`, `packages/source-submissions/src/pages/`, or any source package's pages or panels.
- **Exempt**: copy-only changes, or fixes that restore the layout `design/site.figcraft` already shows. Name the exemption in the pull request description.
- **Process**: update `design/site.figcraft` at `1440 px` and `390 px`, export the changed frames to PNG outside the repository, and ask the owner to approve the preview (required before writing code for any new page or new component). Never commit exported PNGs.
- **Pull request requirements**: list the changed frame names (so the reviewer can export them with `figcraft-cli`), describe the binary `design/site.figcraft` changes in words (pages, frames, and what changed), and record approval as `Design preview approved: <frame names> (<YYYY-MM-DD>)`. Without that line (or an explicit exemption), the pull request is not ready to merge.
- **Done when**: the `design/site.figcraft` change lands with the code (or in an earlier merged pull request), the frames match the rendered pages by eye at both widths, and the pull request description carries the frame list, change description, and approval line.

## Required checks

Every pull request runs these jobs, and each must pass:

| Job | Workflow | Runs |
| --- | --- | --- |
| `Verify` | `.github/workflows/ci.yml` | `mise run check` (format check, lint, import boundaries, typecheck, secret scan), `mise run test` (every test, offline) and `wrangler deploy --dry-run` (Worker bundle check without Cloudflare credentials). |
| `Validate commit history` | `.github/workflows/ci.yml` | `cog check`: every commit message follows Conventional Commits; merge commits are ignored. A secret scan of the pull request's commits, so a secret added and removed again still fails. |
| `Validate PR title` | `.github/workflows/pr-title.yml` | `cog verify` on the title, on every change to the title or the branch. |

Pull request jobs run without Cloudflare secrets and never upload a preview. The deploy workflow, `.github/workflows/deploy.yml`, runs only on `main` and by hand.

## Commit conventions

Write commit messages in English using Conventional Commits, with a scope when it helps:

```text
feat(output-slack): add a Slack output with an injectable transport
refactor(ui): serve the shared app icon and fonts from the ui package
docs: align the project documents with the code
```

The commit-msg hook and `Validate commit history` check every commit's format, and `Validate PR title` checks the title, which becomes the squashed commit on `main`. The independent review checks what no tool can: that the type, the scope and any `!` describe the change.

## Pull request descriptions

Fill in every section of the pull request template:

- **What**: purpose of the change.
- **Why**: context or background behind it.
- **Impact**: affected deployments, stored data, or other packages.
- **Risks**: known gaps, what was not verified, and what could go wrong.
- **Verification**: commands run, their results, any manual checks, and the reviewer, whether it is the same model family as the author or another, and its result.

Keep `.github/pull_request_template.md` in sync with this list.

## Independent review

An isolated review by a reviewer other than the author replaces routine human review. Every pull request gets one.

- Prefer a reviewer from a different model family or harness than the author (for example, Codex or Gemini reviewing a Claude-authored change, or the reverse). This is a preference, not a requirement.
- A reviewer from the same model family as the author is acceptable. The pull request must then say under **Verification** who the reviewer was and that it is the same family.

- The reviewer starts fresh: it gets the pull request diff and the repository, not the author's conversation or reasoning.
- It runs `mise run check` and `mise run test` itself and checks that each pull request:
  - Implements the requested behavior and tests it offline
  - Leaves unrelated files, dependencies and scope untouched
  - Preserves the dependency rule and invariants in [ARCHITECTURE.md](ARCHITECTURE.md), and updates `ARCHITECTURE.md` or `docs/` when a contract changes
  - Introduces no secrets, company names or internal hosts
  - Has a title whose type, scope and any `!` describe the change (CI checks its format)
- The author fixes or answers every finding, and records the reviewer, its family or harness, whether that is the same family as the author or another, and its result under **Verification** in the pull request.
