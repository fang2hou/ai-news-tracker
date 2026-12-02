# Architecture

AI News Tracker Next turns scattered signals (tool changelogs, GitHub projects, Hacker News, selected X accounts, reader submissions) into a judged feed: what happened, why it is worth an engineer's time, and where the original is. It publishes to a reader site and to notification channels.

The predecessor, [AI News Tracker](https://github.com/fang2hou/ai-news-tracker), is a reference for tuned behavior and content only. Its structure is not carried over.

## Design goals

1. **A source is one folder.** Changing how Hacker News is collected, read or judged touches only `source-hn`.
2. **Sources cannot interfere with each other.** Not in polling, not in analysis, not in delivery.
3. **Every publishing decision is explainable and repeatable.** The rule, its version and its exact inputs are stored.
4. **A deployment is a short file.** It picks a locale, a platform, sources, outputs and routes.
5. **A second platform is one added folder.** Core code never names a platform.
6. **No speculative machinery.** No plugin loader, workflow engine, admin UI or configuration database.

## Vocabulary

| Term | Meaning |
| --- | --- |
| Source | A module that watches one kind of upstream and owns everything specific to it |
| Entry | One thing a reader can open: a release, a story, a post, a submission |
| Reading | The model's reading of one entry revision: a document plus a judgment |
| Document | The reader-facing content of a reading, in the deployment locale |
| Verdict | The outcome of a source's rule over a reading: discard, timeline, or notify at a tier |
| Output | A notification channel adapter (Discord, Slack) |
| Route | One source feeding one output, with its own tier floor, pacing, quiet hours and expiry |
| Delivery | One entry sent on one route to one output |
| Platform | The infrastructure adapter: stores, queues, secrets, egress, entry points |
| Deployment | The composition file that wires all of the above |

## Flow

```text
cron tick ─► poll(source) ─► source.poll ──propose/revise──► Entry
                              (private state)                  │
                                                               ▼
                                             read(entry) ─► source.read ─► Reading
                                                               │
                                                               ▼
                                                        source.decide ─► Verdict
                                                               │
                                     ┌─────────────────────────┴───────────────┐
                                     ▼                                         ▼
                              reader site (timeline, entry)        deliver(route) ─► Output
```

The engine knows three steps: poll, read, deliver. Whatever a source does inside its own step (scoring, a relevance pre-check, several model calls) is invisible to the engine.

## What a source owns

A source owns its upstream client, what "new" means, its private observation state, its evidence, its prompt and response schema, its judgment, its decision rule, its configuration schema, and any page that only makes sense for it (the Hacker News trend board, the submission form).

The engine owns entries, readings, verdicts, deliveries, scheduling, leases, retries and routing. It never branches on which source an entry came from.

### Source contract

```ts
export interface Source<Facts, Judgment> {
  readonly id: string;                         // "changelog", "hn", "x", "submissions"
  readonly pollEveryMinutes: number | null;    // null: entries arrive by action, not by poll
  readonly facts: z.ZodType<Facts>;            // schema of the source-owned payload on an entry
  readonly judgment: z.ZodType<Judgment>;
  readonly rule: { id: string; version: string };
  readonly title: Readonly<Record<LocaleId, string>>;   // filter label for this source's entries

  // Observe upstream. Keeps private state in ctx.state and reports entries through
  // ctx.entries.propose (new) and ctx.entries.revise (changed enough to read again).
  poll?(ctx: PollContext<Facts>): Promise<void>;

  // Read one entry revision: gather evidence, call the model, write the document.
  read(ctx: ReadContext, entry: Entry<Facts>): Promise<ReadOutcome<Judgment>>;

  // Pure. The engine stores its inputs, so any entry can be judged again offline.
  decide(input: DecideInput<Facts, Judgment>): VerdictDraft;

  // Pure, over the stored verdict alone: the source's reasons in the locale's words.
  // A score on a short scale also comes as `meter`, which the site draws as segments.
  explain?(input: { verdict: Verdict; locale: LocalePack }): readonly ExplainRow[];
}

type ReadOutcome<Judgment> =
  | { kind: "document"; document: Document; judgment: Judgment; inputHash: string; promptHash: string;
      model: string; evidenceRef: string | null; usage: Usage | null }
  // The read succeeded and found nothing worth publishing.
  | { kind: "nothing"; reason: string; inputHash: string; promptHash: string; model: string; usage: Usage | null };
```

A source may mount its own pages on the reader site (Hacker News mounts its trend board), and accept requests that change something (the submission form).

```ts
// on Source
readonly pages?: Readonly<Record<string, SourcePage>>;   // served at /s/<sourceId>/<pageName>; "" at /s/<sourceId>/

export type SafeHtml = string & { readonly __safeHtml: true };   // produced only by @tracker/ui

export interface SourcePage {
  // Label in the site navigation, per locale. Omit to leave the page out of the navigation.
  readonly nav?: Readonly<Record<LocaleId, string>>;
  render(ctx: PageContext, request: { readonly url: URL }): Promise<PageBody>;
}
export interface PageBody { readonly title: string; readonly html: SafeHtml }

export interface PageContext {
  now(): number;
  readonly locale: LocalePack;
  readonly timeZone: string;
  readonly log: Logger;
  sitePath(path: string): string;              // a path on the site as the browser requests it: under the base
  // Read-only view of this source's private state: get and list only.
  readonly state: Pick<SourceState, "get" | "list">;
  readonly identity: Identity | null;          // who is asking, when the platform knows; null on a panel
  // Read-only view of this source's entries, their current readings and their deliveries.
  readonly entries: {
    get(key: string): Promise<Entry | null>;
    reading(key: string): Promise<Reading | null>;
    deliveries(key: string): Promise<readonly Delivery[]>;
  };
}
```

A page render never writes anything. It gets no model, no fetch, no secrets and no blobs. It builds its markup from `@tracker/ui`'s components, and `toSafeHtml` from `@tracker/ui` is the one function that makes `SafeHtml`. The site serves each page inside the shared layout with the same headers and caching as its own pages, and lists the pages that declare `nav` in its navigation. A page rendered for an identified request is served `private, no-store`, so no cache hands it to anyone else.

### Actions and identity

```ts
// on Source
readonly actions?: Readonly<Record<string, SourceAction>>;   // served at /s/<sourceId>/<actionName>, every method but GET and HEAD

export interface Identity { readonly id: string; readonly name: string }   // id never shown, name may be

export interface SourceAction {
  readonly accepts: readonly string[];         // request media types it reads; the site refuses others
  handle(ctx: ActionContext, request: Request): Promise<Response>;
}

export interface ActionContext {
  now(): number;
  readonly locale: LocalePack;
  readonly log: Logger;
  readonly siteOrigin: string;                 // scheme, host and port only
  sitePath(path: string): string;              // as on a page; an absolute URL is siteOrigin + sitePath(path)
  readonly state: SourceState;                 // read and write, this source's namespace
  readonly secrets: Secrets;
  readonly identity: Identity | null;          // who is asking, when the platform knows
  readonly entries: {
    propose(seed: EntrySeed<Facts>): Promise<{ readonly created: boolean; readonly entry: Entry<Facts> }>;
    get(key: string): Promise<Entry<Facts> | null>;
    reading(key: string): Promise<Reading | null>;   // the entry's current reading, read only
    promote(key: string, by: Identity): Promise<boolean>;
  };
}

// on Platform
identify?(request: Request): Promise<Identity | null>;   // absent: nobody is ever identified
```

- **An action records and returns.** It gets no model and no fetch: reading a link and judging it happen in the source's `read`, on the engine's normal path. `propose` is the poll's own: a new key is stored and its first read enqueued, a known key changes nothing.
- **The engine builds the context.** The platform hands the site the engine's `actionContext(source, identity)` and its own `identify`, so the site never reaches a queue, a secret or the store's writes itself. GET and HEAD always go to pages; an action path without a page answers them 405.
- **One write boundary** comes before every action, from the predecessor's pull request 94, and reads headers only until it passes:
  - a request the browser marks `Sec-Fetch-Site: cross-site` is 403;
  - an `Origin` other than the site's own is 403, `null` included;
  - a body whose media type the action does not declare is 415;
  - a form type a page can post without a preflight (`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`) also needs the site's own `Origin`, which browsers send on every form post. A JSON body needs a preflight the site never grants, so a client that is not a browser may send it without one;
  - a body over 64 KiB is 413, counted as it streams whatever its declared length.
- Every answer to an action is `private, no-store`. An action that throws answers a bare 500 and is logged; nothing of the error reaches the client.
- **Identity** is the platform's to establish. An identity that does not parse, or a failure to identify, is nobody. The Cloudflare and memory platforms identify nobody; a test or a local run can give the memory platform an `identify`.

Three ingestion shapes fit this one contract without special cases:

| Shape | Example | How |
| --- | --- | --- |
| Page diff | Changelog pages | `poll` fetches the page, compares with marks in `ctx.state`, proposes one entry per new release |
| Scheduled list | Hacker News, GitHub releases, X accounts | `poll` lists upstream, updates private tracking state, proposes entries when they qualify |
| Reader action | Submissions | No `poll`; an `action` proposes the entry |

Hacker News is the reason `poll` returns nothing and talks to `ctx` instead. A story is tracked and scored for hours before it qualifies, most tracked stories never become entries, and a published story is revised when it runs hotter than it qualified or its discussion grows. All of that is private to `source-hn`; the engine sees only `propose` and `revise`.

### Entry facts

An entry carries `facts`: a source-owned JSON value validated by the source's schema (a release's version and notes reference, a story's score at qualification). The engine stores it opaquely. There is no shared union of per-source shapes to extend when a source is added.

An entry also carries `tags: string[]` set by the source from its configuration (the product name, the account). Routes may match on tags.

### Presentation

The site never branches on which source an entry came from, so everything it shows per entry arrives as generic presentation data that any source fills in:

```ts
interface Origin { name: string; icon: string | null }   // "Hacker News", "openai/codex", "Claude Code"
interface Pulse { values: number[]; at: number }         // 0–100, oldest first, 1 to 48 points

// on EntrySeed and Entry
origin: Origin;          // icon: a site-relative path the deployment serves, or null for the generic tile
figure: string | null;   // a short figure shown large on the row, such as a version: at most 16 characters
// on Entry only
pulse: Pulse | null;     // how attention moved: display only, never read by a rule

// on PollContext.entries
pulse(key: string, pulse: Pulse): Promise<void>;
```

- `propose` sets `origin` and `figure`, and `revise` may change them. The schemas bound every field. An icon path is plain segments under `/`, with no scheme, host, dot segment, query or fragment.
- `pulse` is outside revisions: it starts no new reading and does not change `version` or `updatedAt`. The store's `setEntryPulse` writes `pulse` alone, so it never makes a concurrent compare-and-set or reading claim fail. An unknown key is ignored.
  - A compare-and-set writes the whole row, `pulse` included. A pulse set while an entry is being read therefore reverts to the one the read claimed, until the next pulse.
- `Source.title` is the filter label for the source's entries. It is per locale, like a page's `nav`.
- `explain` turns a stored verdict's reasons and inputs into the rows a reader sees under "why this was selected", in the locale's words: `{ label, value, meter? }`. A value that is a score on a short scale (a release's impact, 0 to 3) also gives `meter: { value, max }`; the site draws it as segments and keeps `value` as its text. The site adds the generic rows itself: tier, notification state and time.
- A source may fill a panel on a generic page. A panel renders under the rules of a source page and returns `null` when it has nothing to show:

```ts
// on Source
readonly panels?: { readonly timeline?: SourcePanel };

export interface SourcePanel { render(ctx: PageContext): Promise<PanelBody | null> }
export interface PanelBody { readonly title: string; readonly html: SafeHtml }
```

## Data

Two stores with different jobs.

**Engine store.** Fixed tables that every deployment has, implemented once per platform and held to one contract test suite:

| Table | Key | Notes |
| --- | --- | --- |
| `entries` | `hash(source, key)` | url, title, publishedAt, revision, tags, facts, origin, figure, pulse, status, current outcome, listedAt |
| `readings` | `hash(entry, revision, inputHash, promptHash)` | document or the reason there is none, judgment, model, usage; the first reading stored under a key is kept, so a replay is free |
| `verdicts` | append-only per entry | reading id, rule id and version, inputs, outcome, tier, reasons |
| `deliveries` | `hash(entry, output key)` | route, state, attempts, notBefore, expiresAt, dry run, provider message id |
| `schedule` | source id | next poll, poll slot claim, consecutive failures |
| `incidents` | subject and stage | open failures for the status page; the subject is the source for polling and reading, the output for delivery |

**Source state.** One generic partitioned key-value store that sources use for private state:

```ts
interface SourceState {
  get(partition: string, key: string): Promise<Stored | null>;
  put(partition: string, key: string, value: Json, opts?: { expiresAt?: number; ifVersion?: number }): Promise<boolean>;
  delete(partition: string, key: string): Promise<void>;
  list(partition: string, range?: { from?: string; to?: string; limit?: number; reverse?: boolean }): Promise<Stored[]>;
}
```

The engine namespaces it by source id. It is a partition key and a sort key by construction, so it maps to one SQL table or to a DynamoDB-style table equally well. This is what keeps "a source owns its state" from turning into "every source needs a storage adapter on every platform": a platform implements `SourceState` once, and no source ever writes SQL.

**Blobs.** Content-addressed storage for pinned evidence and long notes.

Deterministic ids make every write idempotent under at-least-once queues. The store is the source of truth; a queue message is only a wake-up, and the tick can rediscover any work whose message was lost.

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

## Document vocabulary

Sources write documents from a small closed set of presentation blocks; outputs and the site render blocks and never look at the source.

```ts
interface Document {
  headline: string;
  summary: string;
  blocks: Block[];                 // points | discussion | quote
  links: { source: string; discussion?: string };
  attribution?: string;            // a submitter, an author
}
```

```ts
type Block =
  | { kind: "points"; title?: string; items: { text: string; note?: string; label?: string; mark?: string; strong?: boolean }[] }
  | { kind: "discussion"; summary: string; stances: { label: string; text: string; quote?: string }[] }
  | { kind: "quote"; text: string; source?: string };
```

- A point's `text` is what the source says. Its `note` is the model's reading of that one point, and renderers show it next to that point, never as a comment on the whole entry.
- `label` names a point's kind in the reader's words, such as a changelog's category. Outputs group consecutive points with the same label under one heading.
- `mark` is one pictographic emoji (`⚠️`, `✨`), optionally with a variation selector, a skin-tone modifier or a ZWJ sequence, at most 16 UTF-16 code units; flags, keycaps and text are refused. Outputs show it before such a group's heading. A source fills it from its own table, the same in every locale. It is presentation only: the site does not show it, and a document without it renders its headings as plain text.
- `strong` marks a point the reader needs before the others, such as a breaking change.

The set of sources is open. The set of blocks is closed on purpose: adding a block is a deliberate change to every renderer.

Every link shown to a reader comes from a field the program owns. Model prose is cleaned of URLs and markup before it is stored.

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

## Platforms and deployments

A platform provides the engine store, source state, blobs, queues, secrets, guarded egress, the entry points and, when it can, who sent a request. A deployment composes everything with explicit imports, in two short files. The composition holds what the deployment is; the platform module hands it to a platform together with the site, which a platform may not import itself:

```ts
// composition.ts
export const composition = (): Deployment => ({
  locale: pack("zh-CN"),
  siteOrigin: "https://news.example.com",
  timeZone: "Asia/Tokyo",
  llm: models({ deep: [/* targets */], fast: [/* targets */] }),
  sources: [
    changelog({ watch: [page("claude-code", { /* urls */ }), github("openai/codex")] }),
    hn({ top: 30 }),
  ],
  outputs: { news: discord({ webhookSecret: "DISCORD_NEWS" }) },
  routes: [
    { from: "changelog", to: "news", minTier: 1, expiresAfterHours: 168 },
    { from: "hn", to: "news", minTier: 2, paceMinutes: 10, expiresAfterHours: 6 },
  ],
  maintainer: discord({ webhookSecret: "DISCORD_MAINTAINER" }),
});

// worker.ts
export default cloudflare(composition(), { site: createSite });
```

The end-to-end test builds the same composition on the memory platform, so the test cannot drift from what is deployed.

The site's parts are the engine's, not each platform's. `SiteParts`, `SiteFactory` and `siteParts(deployment, platform, engine, logger)` live in `@tracker/engine`, and `@tracker/site` checks `createSite` against `SiteFactory`, so a change to what the site needs fails typecheck wherever a platform builds it instead of drifting.

Thresholds and watch lists live in this file, validated per source at build time. Changing one is a commit and a deploy. Two runtime switches, pause AI and pause notifications, are platform variables.

A downstream that runs on another platform adds `platforms/<name>` and `deployments/<name>` and edits nothing else. Root tooling discovers both by glob.

Egress is guarded once, in the engine. `guardedFetch({ transport, resolve })` from `@tracker/engine/egress` implements `GuardedFetch` over a platform's own fetch and its own resolver: each hop's host is resolved and refused unless every address it returns is public (`isPublicAddress`), redirects are followed by hand one checked hop at a time, and one timeout and one byte cap cover resolving, every hop and the body. A platform supplies the transport and the resolver (the Cloudflare platform resolves over DNS over HTTPS); it does not reimplement the rules.

## Repository layout

```text
packages/
  kernel/               errors, ids, time, boundary parsing, text and link safety
  editorial/            the editorial rubric and the readers' profile that sources judge by
  engine/               vocabulary, contracts, tick/poll/read/deliver handlers, routing and pacing policy
  llm/                  model client and provider adapters
  locale/               packs: site copy, labels, writing rules
  ui/                   server-rendered layout and components, the shared app icon and fonts
  site/                 timeline, entry and status pages; mounts source pages
  source-changelog/     pages and GitHub projects
  source-hn/
  source-x/             planned (build order step 7)
  source-submissions/
  output-discord/
  output-slack/
platforms/
  memory/               in-process platform for tests and local runs
  cloudflare/
deployments/
  personal/
```

Every source package has the same files: `index.ts` (factory), `config.ts`, `read.ts`, `prompt.ts`, `judgment.ts`, `decide.ts`, `facts.ts`, `poll.ts` when it polls, optional `pages/` and `actions/`, an optional `offline.ts`, fixtures and a README.

### Dependency rule

| Package | May import |
| --- | --- |
| `kernel`, `editorial` | nothing |
| `engine` | `kernel` |
| `llm`, `locale`, `ui` | `kernel`, `engine` |
| `source-*` | `kernel`, `engine`, `llm`, `locale`, `ui`, `editorial` |
| `output-*` | `kernel`, `engine`, `locale` |
| `site` | `kernel`, `engine`, `locale`, `ui` |
| `platforms/*` | `kernel`, `engine` |
| `deployments/*` | anything |

A source never imports another source, an output, a platform or a deployment. Lint enforces the table per workspace package, and a fixture that breaks it must fail.

## Testing

The standard Node test runner, offline. Each package keeps its tests and fixtures beside its code, so changing one source runs one package's tests. The engine ships in-memory reference implementations of its ports (`@tracker/engine/memory`) and the contract suites every platform's stores must pass (`@tracker/engine/testing`), so a source, an output or the site can be tested without a platform. The memory platform is a thin wrapper over the reference implementations. One end-to-end test, in a deployment package, runs the whole flow on the memory platform with a fake model and a fake output.

Any deployment can build that test from shared parts:

- `memoryRun(deployment, { site, clock, fetch, secrets })` from the memory platform builds the engine and the site exactly as a platform's entry points do, through the engine's `siteParts`. The caller advances time and the queues, and reads and posts pages under the site's base.
- `answeringLlm(answer)` from `@tracker/engine/testing` turns per-prompt answers into a model.
- Each source's `offline.ts` answers its own prompts in the deployment's locale and validates against its own response schema. Hacker News also simulates its upstream there.
- A deployment keeps only what is its own: its saved fixtures and the order in which it asks its sources.

## Build order

1. Skeleton: tooling, `kernel`, `engine` contracts, memory platform, lint boundaries.
2. First slice on the memory platform: one changelog page through read, verdict, dry-run delivery and the entry page.
3. Cloudflare platform and the first personal deployment.
4. The rest of the changelog family and GitHub projects.
5. Hacker News, with its trend page.
6. Timeline, status page and visual design.
7. X accounts.
8. Submissions.

Every step but 7 is built; X accounts wait on the first open question below.

## Deliberately not built

Translation and polish stages, per-language documents, a configuration database and its admin and drift tooling, a generic item state machine, clustering, budgets, update alerts, more than one storage adapter before a second platform exists, and Discord as an event source.

## Open questions

1. How selected X accounts are listed: the predecessor can read one known post but cannot list an account's posts.
2. Whether an always-on event listener is ever needed; nothing in this design depends on one.
