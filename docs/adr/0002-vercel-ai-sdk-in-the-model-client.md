# ADR-0002: The Vercel AI SDK in the model client, outside Next.js

- **Status**: accepted
- **Date**: 2026-12-03

## Context

The shared guidelines (`libraries/vercel-ai-sdk`) rate the Vercel AI SDK as situational: use it only in a Next.js project that uses its streaming or UI integration, and never just to call an LLM API. This project has no Next.js and streams nothing to a browser.

What the project does need from its model client (`packages/llm`) is:

- Structured output: every reading is a JSON object validated by a source's zod schema (`generateText` with `Output.object`).
- Several providers behind one call: OpenAI-compatible Chat Completions (OpenRouter, Hyper, Command Code) and Anthropic Messages, tried in an ordered list per role, with a deployment able to inject its own provider (one that signs requests, for example).
- Every request through the platform's guarded egress (`fetch` injected per call), a deadline across all targets, and one classification of provider errors into the engine's error codes.

The SDK's provider packages (`@ai-sdk/anthropic`, `@ai-sdk/openai-compatible`) accept an injected `fetch` and share one `LanguageModel` interface, and the SDK parses structured output against a zod schema. `packages/llm` adds the ordered fallback, the deadline, the error classification and the logging on top.

## Decision

`packages/llm` implements the engine's `Llm` port on the Vercel AI SDK, and it is the only package that imports `ai` or `@ai-sdk/*`.

Scope: the SDK is used for provider adapters, `generateText` and `Output.object`. Its retries are off, and none of its UI or streaming features are used. Sources and the engine see only the `Llm` port, so the SDK can be replaced inside this one package.

## Alternatives Considered

### Each provider's own SDK, or plain `fetch` per API

- Pros: follows the guideline literally; no intermediate abstraction.
- Cons: two or more wire formats to implement and keep current (OpenAI-compatible and Anthropic), each with its own structured-output mechanics and error shapes; schema-validated output and the injected `fetch` would be re-implemented per provider.
- Why not chosen: it rebuilds the part of the SDK this package actually uses, in more code that has to be maintained.

### A different multi-provider library

- Pros: could offer the same provider abstraction.
- Cons: none of them is a guideline default either, and the AI SDK has the most mainstream usage and documentation, which models rely on when they generate code.
- Why not chosen: it changes the dependency without removing the deviation.

## Consequences

- One code path serves every target, known or injected, and structured output is validated by the same zod schemas the sources already own.
- The project tracks the SDK's major versions (`ai`, `@ai-sdk/*` in the `catalog`), and their breaking changes land in one package.
- The SDK brings features this project does not use (UI hooks, streaming helpers); the boundary rules keep them out of every other package.

## Review Triggers

- The SDK drops injected `fetch`, `Output.object` or the OpenAI-compatible adapter, or a major version makes the adapter costly to keep.
- The guidelines name a default library for non-Next.js LLM clients.
- The project ends up with a single provider and API, so the abstraction no longer pays for itself.
