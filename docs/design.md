# Design

The engine schedules polls, reads entries, paces deliveries and tracks failures under rules that span packages. [ARCHITECTURE.md](../ARCHITECTURE.md) gives the overview and invariants; [contracts.md](contracts.md) defines the interfaces.

## Work and isolation

Work runs as three job kinds, each on its own queue: `poll {source}`, `read {entry}`, `deliver {route}`. A fourth, `digest {digest, period}`, rides on the read queue ([Digests](#digests)).

- **Polls are isolated per source.** Each poll runs as its own invocation with its own time and request budget. A failing secret, a slow upstream or an invalid configuration slice for one source cannot stop another.
- **First readings go straight to the queue.** Re-readings (revisions) are marked due and released by the tick with a per-source cap, so a wave of Hacker News refreshes cannot hold back a new release.
- **Leases, attempts and a sweep** recover work independently of queue retries.
- An entry's status is `queued`, `reading`, `listed`, `discarded` or `failed`. Nothing else.

## Verdicts

`decide` returns `discard`, `timeline` or `notify` with a tier from 1 to 3, where 3 is the most important, and a list of reasons. The engine stores it with the rule id, the rule version and the exact inputs.

- Automatic updates only raise an entry's outcome: a later reading or rule may promote `timeline` to `notify`, never demote or unlist.
- A promotion plans deliveries on the entry's routes. A delivery is keyed by entry and output, not by route, so two routes to one output share it: planning writes the delivery when the entry has none for that output, revives a `skipped` one, and leaves every other delivery as it is.
- **An identified reader may publish an entry regardless of its verdict**, through an action's `entries.promote(key, by)`. The engine appends a verdict under its own rule `engine.promote` (with `by` in its inputs) for the entry's current reading, lists the entry as `notify` at the highest tier floor among its matching routes (never below its current tier, or 1 when no route matches), and plans deliveries like any `notify` verdict. Promotion requires a stored reading with a document, so a source whose discarded entries can be promoted must still write a document during `read`. It rejects unknown entries and entries currently being read, and repeating the call after promotion appends nothing. The entry page shows who promoted the entry beside the source's own reasons.
- Rules change often. Judging stored inputs again under a new rule is an explicit operator command with a time bound and a preview; it does not run by itself on deploy.
- **An operator's re-read replaces instead of promoting.** See [Re-reading an entry](#re-reading-an-entry).

## Re-reading an entry

A release or a story read wrongly (a one-off "nothing", a bug fixed since) is repaired by reading it again on the operator's request: `requestReread(store, id, { model, delivery }, at)` from `@tracker/engine`, which a deployment's command calls ([the personal runbook](../deployments/personal/README.md#re-reading-entries)).

- **The request** is one compare-and-set on the entry, like a poll's revision: a new revision, so a new reading id, `queued`, due now, with a full set of attempts, and `reread: { model, delivery, requestedAt, revision }`. An entry being read is refused untouched, so a request never races a read in flight, and a poll's revision that lands in between only makes it try again on top. A listed entry keeps its page and document while it waits. The tick releases it like any due read.
- **The read** carries out a request while `reread.revision` is above `readRevision`, so a poll's revision in between does not lose it. It is an ordinary read with three differences. A `model` names one target of the deployment's chain, by its `provider/model` name: every model call of the read goes to that target alone, with its own options and time limit, and the reading records it. A pinned target never takes longer than the chain, so a re-read fits the read lease with the recheck like any read. The new verdict replaces the outcome and tier, down as well as up. And deliveries follow the request's `delivery`.
- The pause switches hold a re-read like any read and its sends like any send.

### Outcomes

Every reading and verdict is kept as history; what changes is what the entry shows and links.

| Before | New reading | After |
| --- | --- | --- |
| Not listed: nothing, discarded or failed | A document the rule publishes | Listed with the new document and verdict; the tracked-tools panel links it |
| Not listed | Nothing, or a document the rule discards | Not listed, with the new reading |
| Listed | A document the rule publishes | The new document and verdict, the tier up or down, `notify` or not |
| Listed | A document the rule discards | Still listed, with its outcome; the new document is shown, as after any read |
| Listed | Nothing | Unchanged: the old document, outcome and message stay |
| Any | A failure that is not retried | Where it stood; the request is over |

A re-read never unlists. The entry page and every link already posted to it stay valid, and a "nothing" is the answer known to be wrong at times: the changelog source already asks twice before it settles on nothing, and a false nothing that withdrew a published article could only be undone by another re-read.

### Delivery

Delivery follows the verdict that now stands, and only when it notifies. `auto` plans like a read: a route past its deadline delivers nothing. `send` plans with the route's whole lifetime from now, past the deadline. `skip` plans nothing and changes no delivery. A posted message is never edited: a second message is only ever a new post marked as an update, and only `send` makes one. A delivery that does not exist yet, or was skipped below the tier floor, is planned as on a read. A settled one is planned again as `pending`, through `replanDelivery`, a compare-and-set on its state, attempts and time, carrying `reread: { readingId, mode, updated }`:

| Delivery before | `auto` | `send` |
| --- | --- | --- |
| A message may have reached readers: `sent` live, `unknown`, or any state after a re-read already planned a marked post | Left as it is: `auto` never makes a second message | `updated: true`, a new post marked as an update; the earlier message stays |
| Nothing reached anyone: `failed`, `expired` or a dry run | A first post, before the deadline | A first post |
| `pending` or `sending` | Left as it is; the send carries the document current when it goes out | The same |
| Any, below the tier floor | Left as it is, so a message already posted stays | The same |

A delivery is planned again once per reading: a replayed read job, a redelivered message or a tick finds `reread.readingId` already equal and plans nothing, and a send settles once as any send does, so no retry posts twice. A read that stops between settling the entry and planning plans when its job comes back, within the lease, from the request it left on the entry. A re-read that delivers nothing (`skip`, or a result that does not stand) leaves that request with `delivery: "skip"`, so its replay plans nothing either; a read that failed for good leaves `readRevision` below `revision`, and a replayed job of it plans nothing at all.

## Delivery

A route is `(source, optional tags) → output` with its own policy:

```ts
{ from: "hn", to: "news", minTier: 2, paceMinutes: 10, expiresAfterHours: 6 }
```

- **Pacing is per route.** A burst on one route never delays another route, including another route to the same output.
- **A deliver job names a route, not a delivery.** When the route's slot is free, the handler sends the highest tier first, then the oldest. Order never depends on queue arrival.
- **Never twice.** A delivery is unique per entry and output. `sent` and `unknown` are final for the engine's own work; only an operator's re-read with delivery `send` plans one again, once per reading and route, as a new post marked as an update. An ambiguous send is never retried and blocks only its own route for one interval.
- A route may set an earlier absolute delivery `deadline` from the entry. Planning and the last check before sending use the earlier of this deadline and the queue expiry, including for existing pending rows, except for a delivery an operator's re-read planned with `send`. An expired delivery never calls the output.
- **Pacing does not extend life.** Time spent waiting behind a burst counts toward a delivery's life, so under a burst the oldest low-tier items expire as notifications and remain on the timeline.
- **A route below its tier floor still records a `skipped` delivery with the reason**, so "why was this not sent" has an answer. A later promotion revives a skipped delivery.
- **Dry run** follows the whole path, claim and pacing included, and stops only before the output call.

Each delivery passes one self-contained message to the output, which never reads the store:

```ts
interface OutputMessage {
  entry: Pick<Entry, "id" | "source" | "url" | "title" | "tags" | "publishedAt">;
  origin: { name: string; iconUrl: string | null };   // the entry's origin; the icon as an absolute URL
  document: Document;
  tier: Tier;
  detailUrl: string;                                  // the entry's page on the reader site
  updated: boolean;                                   // an operator's re-read posting an entry already posted again
}
```

The engine builds both URLs from `siteOrigin`. `detailUrl` is under the site's base; `iconUrl` is not, because source icons are files the deployment serves at the root paths it gives them.

Every channel builds notification cards with the same engine helper, `outline(document)`: the summary, every point grouped by label, each with its note right under it, and the discussion summary. The outline cuts nothing; an output whose platform would refuse the whole card drops points from the end, each with its note, until it fits. The entry page shows the full document, including the discussion's stances.

## Digests

A digest writes one issue per period from what was listed in the period's window, publishes it on the site, and may send it to one output.

- **No cron of its own.** Every minute the tick works out each digest's current period from its schedule in the deployment's time zone, and once the period's write time has passed and it is not yet stale, inserts its issue as `queued` and enqueues a `digest` job. The insert is keyed by `digest:period`, so a period has one issue however often the tick or the queue repeats; a period the deployment missed while it was down is never opened later. A period is named by the local date its window closes on, and windows tile: each starts where the previous one ended, so an entry is in exactly one. A window closes at the same local time every period, so across a daylight saving change a day's window runs 23 or 25 hours (a week's 167 or 169); a closing time the change repeats is its first instant, and one it skips is read on the clock from before the change.
- **The input is the timeline.** The window's items are the entries listed in it that have a document, with their tier, whether their source's entries are releases, and whether a delivery of theirs was sent. A digest weights them itself; the engine passes them all, read in three store calls per page of 100 entries, so a busy week stays far inside the 1,000 D1 queries a Workers Paid invocation may make. D1 makes one query per nonempty bulk read. A key-value store without multi-key queries may instead read each distinct key or partition with bounded concurrency; it must not scan the table.
- **Writing is leased like a reading.** A handler claims the issue for 14 minutes by default, a minute inside a queue consumer's 15-minute wall limit on Workers, and the writer stops starting work a minute before the lease ends. A digest may bring its own model client, so its targets can have longer limits than a reading's, as long as the whole chain fits the lease. A handler that dies leaves the claim to expire and the next tick to retry, up to three attempts in all; a retryable error is retried after two, then five minutes, a permanent one fails the issue at once. A store or blob call that throws is retryable, not permanent. Pause AI holds the issue `queued` without spending an attempt. Expiry makes the issue claimable again; it does not stop the old handler, whose settlement still lands if nobody claimed the issue since and loses the version check if somebody did. A handler that loses records no incident.
- **A long piece is written in steps.** A writer with more work than one lease holds returns a draft, a JSON value. The engine keeps it as a blob, puts the issue back to `queued` with the draft's reference and attempts reset, and enqueues the next step at once; the writer is called again in a new lease with the draft. Each step has its own lease, attempts and backoff, and a failed step is retried from the draft it was given, so earlier steps are never redone. A writer still returning drafts after 16 steps fails the issue. Only the first step reads the window; a later step works from its draft. A draft blob that is gone or unreadable starts the writing over from the window, while failing to reach the blob store is retried with the draft pointer kept. On a step's last attempt the writer is told so, and keeps what it can rather than fail the issue. A writer reads an item's original through its source (`Source.original` over the evidence blob the reading kept), never through the engine.
- **A quiet period publishes nothing.** An empty window, or a writer that returns `nothing`, records the issue as `skipped` with the reason: no page, no send, no model call when the writer can tell without one.
- **Publishing is a time, not a write.** A `written` issue appears on the site at its publish time. When the digest has an output, the issue is sent at the same time under the rules of a delivery: one attempt at a time, `sent` and `unknown` final, an ambiguous send never retried, a send past the stale time `expired`, and pause notifications respected.
- **Failures surface like a source's.** A failing write opens an incident with the digest as subject and `digest` as stage; a failing send opens one with the output as subject and `deliver` as stage. Both show on the status page and reach the maintainer output after three failures or thirty minutes.
- **The model writes plain prose.** A body is cleaned of URLs and markup like a document, the engine refuses a body that links an entry outside the window, and the page and the output add every link from the entry ids. Length is asked for in the prompt, never enforced by cutting the answer.

## Prompts and models

- A prompt lives in its source. Text shared by more than one source (house style, locale writing rules, the brief and its lengths, the plain-prose rules, the editorial rubric, the definition of an insight) lives in one place and is included by reference. The editorial rubric is `@tracker/editorial`: its anchor text, its score schema, the readers' profile (who they are, which a deployment may set, and what they follow) and the fixed reader profile (their languages and plans) it is scored against, and the relevance and importance derived from the scores, which the model never chooses.
- A prompt's version is a hash of its system text and response schema, shared text included. Editing shared text therefore invalidates every reading that used it, without anyone remembering to bump a constant.
- Sources ask for a model by role (`deep`, `fast`). The deployment maps roles to providers and fallbacks with `models()` from `llm`, and the engine builds the client from the platform's secrets, egress and clock, since neither the engine nor a platform may import `llm`.

## Locale

Each deployment configures a single locale pack, which sets the site copy, output labels and model output language. Documents are stored in that language alone, with no translation stage or per-language copies.

Code, logs, errors and repository documents are English. Reader-facing text comes only from a locale pack, from a source's own table for terms only that source uses, or from verbatim source content.

A term only one source uses (a changelog's category names, for example) lives in that source's package as a table over every locale, typed so a missing locale fails typecheck. The shared packs hold only text that the site, the outputs or more than one source use.

## Reader site

Every platform serves HTML from the same server-rendered handler, with no client framework or separate read API.

- Entry pages carry their own title and description, so a link pasted into a chat unfurls as the entry.
- Pages work without JavaScript; small scripts are progressive.
- The site may be mounted under a path. Any path after the origin in `siteOrigin`, such as `https://example.org/news`, acts as the base path: the handler serves requests only under that prefix (redirecting the bare path without a trailing slash), and places every page, action, hashed stylesheet and script, link, form action, redirect, canonical URL and outbound notification link under it. Paths in code stay site-relative (`/e/<id>`, `/s/<source>/<page>`), and a page or an action writes them through `sitePath`. Files the deployment serves itself (the app icon, the fonts, source icons) keep the root paths it gives them, so a platform can serve them from a separate static host. The app icon and the fonts are the same for every deployment, so they live in `@tracker/ui`'s `public/` (`UI_PUBLIC_DIR`), and a deployment serves them beside its own source icons without reaching into another deployment. The origin check on actions compares the origin alone.
- Model prose and verbatim source text show a balanced backtick span as inline code (`prose` in `@tracker/ui`). Everything is escaped, inside a span too, and no other markup is read; titles and descriptions for the page head and link previews drop the backticks.
- Generic pages: timeline, entry, status, and for each digest an archive at `/d/<digest>` and an issue page at `/d/<digest>/<period>`, both in the navigation right after the timeline. A source may mount its own pages, built from the shared `ui` components.

## Failures

A linked page that cannot be read is not a failure of the reading: the source goes on from what else it has, and a wall or a denial is never retried within the read or passed to the model ([Linked pages](contracts.md#linked-pages)).

Hacker News finishes its comment requests before linked-page recovery. PDF conversion gets up to 10 seconds, with up to 20 seconds for the GitHub raw request and conversion combined. Before each optional stage, the reader requires its budget plus 135 seconds of lease time for the deep model and settlement. The personal deployment sends eligible complete PDFs to its Workers AI binding and keeps only bounded plain text as source evidence. The request disables metadata and embedded image conversion. Empty scans and conversion failures fall back to the post text, discussion or submitter note where available. A local time race bounds the wait for Workers AI.

The linked-page readers can recover the start of oversized HTML, XHTML, plain text and Markdown in the original guarded request. Partial HTML must contain readable prose after incomplete and hidden markup is removed. The telemetry records partial coverage even if extraction yields nothing. When an excerpt reaches the model, the evidence marks it as truncated and the prompt limits coverage claims to the excerpt.

A failing stage is recorded as an incident per subject and stage and shown on the status page. The subject is what is broken: the source when polling or reading fails, the digest when writing an issue fails, the output when delivery or an issue's send fails. Every route to one output shares its delivery incident, so a healthy output never clears a broken one's, and a dry run, which never calls its output, neither opens nor clears one. Incidents never travel on a route. A deployment may configure one maintainer output (a separate webhook or direct message): the engine announces an incident there once after three consecutive failures or thirty minutes open, and announces recovery once if the incident itself was announced.

## Testing

Packages run offline tests on the built-in Node test runner. Each package keeps its tests and fixtures beside its code, so changing one source runs one package's tests. The engine ships in-memory reference implementations of its ports (`@tracker/engine/memory`) and the contract suites every platform's stores must pass (`@tracker/engine/testing`), so a source, an output or the site can be tested without a platform. The memory platform is a thin wrapper over the reference implementations. One end-to-end test, in a deployment package, runs the whole flow on the memory platform with a fake model and a fake output.

Any deployment can build that test from shared parts:

- `memoryRun(deployment, { site, clock, fetch, secrets })` from the memory platform builds the engine and the site exactly as a platform's entry points do, through the engine's `siteParts`. The caller advances time and the queues, and reads and posts pages under the site's base.
- `answeringLlm(answer)` from `@tracker/engine/testing` turns per-prompt answers into a model.
- Each source's `offline.ts` answers its own prompts in the deployment's locale and validates against its own response schema. Hacker News also simulates its upstream there.
- A deployment keeps only what is its own: its saved fixtures and the order in which it asks its sources.
