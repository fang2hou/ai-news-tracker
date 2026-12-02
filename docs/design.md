# Design

How the engine schedules, judges, delivers and fails, and the rules that span packages. [ARCHITECTURE.md](../ARCHITECTURE.md) gives the overview and the invariants; [contracts.md](contracts.md) defines the interfaces.

## Work and isolation

Three job kinds, each on its own queue: `poll {source}`, `read {entry}`, `deliver {route}`.

- **Polls are isolated per source.** Each poll runs as its own invocation with its own time and request budget. A failing secret, a slow upstream or an invalid configuration slice for one source cannot stop another.
- **First readings go straight to the queue.** Re-readings (revisions) are marked due and released by the tick with a per-source cap, so a wave of Hacker News refreshes cannot hold back a new release.
- **Leases, attempts and a sweep** recover work independently of queue retries.
- An entry's status is `queued`, `reading`, `listed`, `discarded` or `failed`. Nothing else.

## Verdicts

`decide` returns `discard`, `timeline` or `notify` with a tier from 1 to 3, where 3 is the most important, and a list of reasons. The engine stores it with the rule id, the rule version and the exact inputs.

- An entry's outcome only moves up automatically: a later reading or a later rule may promote `timeline` to `notify`, never demote or unlist.
- A promotion plans deliveries only on routes that have none for that entry.
- **Someone may publish an entry whatever its verdict said**, through an action's `entries.promote(key, by)`. The engine appends a verdict under its own rule `engine.promote`, with `by` in its inputs, for the entry's current reading, then lists the entry as `notify` at the highest tier floor among the routes it travels on (never below its current tier, 1 with no route), and plans deliveries as any `notify` verdict does. It needs a stored reading with a document, so a read must always write one if a later override is to have something to publish. It refuses an unknown entry and one being read. Asking again once it is done appends nothing. The entry page names who promoted an entry beside the source's own reasons.
- Rules change often. Judging stored inputs again under a new rule is an explicit operator command with a time bound and a preview; it does not run by itself on deploy.

## Delivery

A route is `(source, optional tags) → output` with its own policy:

```ts
{ from: "hn", to: "news", minTier: 2, paceMinutes: 10, quiet: { start: "23:00", end: "07:00", timeZone: "Asia/Tokyo" }, expiresAfterHours: 6 }
```

- **Pacing is per route.** A burst on one route never delays another route, including another route to the same output.
- **A deliver job names a route, not a delivery.** When the route's slot is free, the handler sends the highest tier first, then the oldest. Order never depends on queue arrival.
- **Never twice.** A delivery is unique per entry and output. `sent` and `unknown` are final. An ambiguous send is never retried and blocks only its own route for one interval.
- **Quiet hours hold; pacing does not extend life.** Nothing goes out on a route during its quiet hours, wherever its deliveries were planned, and time in quiet hours never counts toward a delivery's life. Time spent waiting behind a burst does, so under a burst the oldest low-tier items expire as notifications and remain on the timeline.
- **A route below its tier floor still records a `skipped` delivery with the reason**, so "why was this not sent" has an answer. A later promotion revives a skipped delivery.
- **Dry run** follows the whole path, claim and pacing included, and stops only before the output call.

An output is handed one message per delivery and never reads the store:

```ts
interface OutputMessage {
  entry: Pick<Entry, "id" | "source" | "url" | "title" | "tags" | "publishedAt">;
  origin: { name: string; iconUrl: string | null };   // the entry's origin; the icon as an absolute URL
  document: Document;
  tier: Tier;
  detailUrl: string;                                  // the entry's page on the reader site
}
```

The engine builds both URLs from `siteOrigin`. `detailUrl` is under the site's base; `iconUrl` is not, because source icons are files the deployment serves at the root paths it gives them.

What a notification card shows of a document is one rule for every channel, `outline(document)` in the engine: the summary, at most three points (two beside a discussion) grouped by label, at most two notes on those points (strong points first), the discussion's summary, and no quote. The rest is on the entry page.

## Prompts and models

- A prompt lives in its source. Text shared by more than one source (house style, locale writing rules, the editorial rubric) lives in one place and is included by reference. The editorial rubric is `@tracker/editorial`: its anchor text, its score schema, the readers' profile it is scored against, and the relevance and importance derived from the scores, which the model never chooses.
- A prompt's version is a hash of its system text and response schema, shared text included. Editing shared text therefore invalidates every reading that used it, without anyone remembering to bump a constant.
- Sources ask for a model by role (`deep`, `fast`). The deployment maps roles to providers and fallbacks with `models()` from `llm`, and the engine builds the client from the platform's secrets, egress and clock, since neither the engine nor a platform may import `llm`.

## Locale

One locale per deployment, given as its pack. It drives the site copy, output labels and the language the model writes in. Documents are stored in that one language; there is no translation stage and no per-language document.

Code, logs, errors and repository documents are English. Reader-facing text comes only from a locale pack, from a source's own table for terms only that source uses, or from verbatim source content.

A term only one source uses (a changelog's category names, for example) lives in that source's package as a table over every locale, typed so a missing locale fails typecheck. The shared packs hold only text that the site, the outputs or more than one source use.

## Reader site

Server-rendered HTML from the same handler on every platform. No client framework and no separate read API.

- Entry pages carry their own title and description, so a link pasted into a chat unfurls as the entry.
- Pages work without JavaScript; small scripts are progressive.
- The site may be mounted under a path. A path after the origin in `siteOrigin`, such as `https://example.org/news`, is the base: the handler answers only below it (the base without its slash redirects to it), and every page, action, hashed stylesheet and script, link, form action, redirect, canonical URL and link an output sends is under it. Paths in code stay site-relative (`/e/<id>`, `/s/<source>/<page>`), and a page or an action writes them through `sitePath`. Files the deployment serves itself (the app icon, the fonts, source icons) keep the root paths it gives them, so a platform can serve them from a separate static host. The app icon and the fonts are the same for every deployment, so they live in `@tracker/ui`'s `public/` (`UI_PUBLIC_DIR`), and a deployment serves them beside its own source icons without reaching into another deployment. The origin check on actions compares the origin alone.
- Generic pages: timeline, entry, status. A source may mount its own pages, built from the shared `ui` components.

## Failures

A failing stage is recorded as an incident per subject and stage and shown on the status page. The subject is what is broken: the source when polling or reading fails, the output when delivery fails. Every route to one output shares its delivery incident, so a healthy output never clears a broken one's, and a dry run, which never calls its output, neither opens nor clears one. Incidents never travel on a route. A deployment may name one maintainer output (a separate webhook or a direct message); an incident is announced there once, when it reaches three consecutive failures or has been open thirty minutes, and its recovery is announced once, only if the problem was.

## Testing

The standard Node test runner, offline. Each package keeps its tests and fixtures beside its code, so changing one source runs one package's tests. The engine ships in-memory reference implementations of its ports (`@tracker/engine/memory`) and the contract suites every platform's stores must pass (`@tracker/engine/testing`), so a source, an output or the site can be tested without a platform. The memory platform is a thin wrapper over the reference implementations. One end-to-end test, in a deployment package, runs the whole flow on the memory platform with a fake model and a fake output.

Any deployment can build that test from shared parts:

- `memoryRun(deployment, { site, clock, fetch, secrets })` from the memory platform builds the engine and the site exactly as a platform's entry points do, through the engine's `siteParts`. The caller advances time and the queues, and reads and posts pages under the site's base.
- `answeringLlm(answer)` from `@tracker/engine/testing` turns per-prompt answers into a model.
- Each source's `offline.ts` answers its own prompts in the deployment's locale and validates against its own response schema. Hacker News also simulates its upstream there.
- A deployment keeps only what is its own: its saved fixtures and the order in which it asks its sources.
