# ADR-0001: Hand-written routes, with Hono only for `hono/html`

- **Status**: accepted
- **Date**: 2026-12-03

## Context

The shared guidelines (`libraries/typescript-backend`) prefer Hono for TypeScript backend services: its router, validator middleware and typed RPC client (`hono/client`).

The reader site is not an API service. [docs/design.md](../design.md#reader-site) fixes its shape: every platform serves HTML from one server-rendered handler, with no client framework and no separate read API. The handler in `packages/site/src/site.ts` routes a handful of fixed paths (the timeline, the status page, an entry, a source's mounted pages and actions, and the hashed stylesheet and script). It also does work a router does not do for it: it strips an optional base path from `siteOrigin`, checks the origin of every action, and picks a cache policy per response. Sources mount their own pages and actions at build time, so the route table is data the site already holds, not a list of handlers to register.

The site runs inside a Cloudflare Worker, on the memory platform in tests, and under `mise run serve` on Node. All three call it with a Web-standard `Request` and expect a `Response`. No client calls a typed route: the readers' browsers follow links and submit forms.

What the site does need from a library is escaping: every string placed into markup must be escaped unless it is already markup. `hono/html` supplies that tagged template, and `@tracker/ui` wraps it to mint the only `SafeHtml` values (`packages/ui/src/html.ts`, `packages/ui/src/safe.ts`).

## Decision

The site routes requests with its own small handler over Web-standard `Request` and `Response`, and uses Hono only for the `hono/html` tagged template, imported in `@tracker/ui` alone.

Scope: `packages/site` and `packages/ui`. No other package imports `hono`. A platform calls the site's `fetch`-shaped handler; it never mounts it on a framework.

## Alternatives Considered

### Hono's router and middleware for the site

- Pros: the guideline's default; a familiar route table for models and contributors; validator middleware and `hono/client` are available if an API appears.
- Cons: the base path, the per-response cache policy and the origin check would still be written by hand, as middleware instead of plain functions; mounted source pages would be translated into route registrations at startup; `hono/client` has no caller, since no client calls typed routes.
- Why not chosen: it adds a layer that the handler's few fixed paths do not need, while the logic specific to this site stays the same size.

### A different template library, or a hand-written escaper

- Pros: no framework dependency at all.
- Cons: a hand-written escaper is security-sensitive code to own and test; other template libraries bring a JSX build step or a runtime the Worker does not need.
- Why not chosen: `hono/html` is a small, maintained, Web-standard escaping template, and it is already the guideline's preferred vendor.

## Consequences

- The site's routing stays readable top to bottom in one function, and every platform runs the same handler without an adapter.
- Escaping comes from a maintained library; `SafeHtml` can be made only through `@tracker/ui`.
- A reader or model expecting a Hono app will not find one: this ADR and `docs/design.md` say why.
- If a JSON API or a second client appears, its routes need their own validation, which the hand-written handler does not provide.

## Review Triggers

- The site gains a JSON API, or a client that would benefit from typed routes (`hono/client`).
- The route table grows past what one function reads clearly, for example parameterised routes beyond the entry path.
- `hono/html` is deprecated or split out of Hono.
