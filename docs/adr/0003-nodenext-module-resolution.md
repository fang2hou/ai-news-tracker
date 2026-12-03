# ADR-0003: NodeNext module resolution

- **Status**: accepted
- **Date**: 2026-12-03

## Context

The shared guidelines (`toolchain/typescript`) give applications `"module": "ESNext"` with `"moduleResolution": "Bundler"`, and reserve `NodeNext` for Node libraries.

This project runs its TypeScript on Node directly, with no build step: the tests (`mise run test`), the boundary and tooling scripts, and the local site (`mise run serve`) all run `.ts` files with Node's type stripping. Only the Worker is bundled, by Wrangler, for deployment. Code that typechecks must therefore also resolve under Node's own ESM rules: relative imports need their extension, a package import needs a matching `exports` entry, and nothing may rely on a bundler's extension guessing or directory indexes.

`Bundler` resolution accepts imports that Node rejects at run time, such as an extensionless relative import. The failure would show up only when a test or script runs, or not at all in a file no test loads.

## Decision

Every package typechecks with `"module": "nodenext"` and `"moduleResolution": "nodenext"` (`tsconfig.base.json`), together with `allowImportingTsExtensions`, `erasableSyntaxOnly` and `verbatimModuleSyntax`, and relative imports end in `.ts`.

Scope: every workspace package and `tooling/`. The Worker's separate typecheck (`tsconfig.worker.json`) extends the same base.

## Alternatives Considered

### `ESNext` with `Bundler`, as the guideline gives applications

- Pros: the guideline default; tolerant of import styles that bundlers accept.
- Cons: typecheck passes for imports Node cannot load, which breaks the code that runs unbundled: every test, the tooling and the local site.
- Why not chosen: the typecheck would stop guaranteeing that the code runs as it is run here.

### Add a build step so everything runs bundled

- Pros: would make `Bundler` resolution correct everywhere.
- Cons: a build before every test run and script, source maps to debug through, and a second artefact tree to keep out of the repository.
- Why not chosen: running TypeScript on Node directly is a deliberate simplification of this project ([DEVELOPMENT.md](../../DEVELOPMENT.md#coding-standards)).

## Consequences

- Typecheck rejects the import mistakes this setup is prone to: a relative import without its extension, a directory import, and a package import that its `exports` does not declare. A dependency whose type declarations promise more than its JavaScript ships can still fail at run time; the offline tests catch that only where they exercise the affected import.
- Relative imports carry a `.ts` extension, and a workspace package is imported only through the entry points its `exports` declares.
- Wrangler's bundler accepts the same code, so the Worker build needs no separate settings.
- Contributors used to bundler projects must write explicit extensions; typecheck reports any they miss.

## Review Triggers

- The project adopts a build step for tests or local runs.
- Node's type stripping changes how it resolves `.ts` specifiers.
- The guidelines change their resolution advice for code that runs on Node unbundled.
