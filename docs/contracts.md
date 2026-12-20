# Contracts

Every source, output, platform and deployment integrates with the engine through explicit TypeScript contracts. [ARCHITECTURE.md](../ARCHITECTURE.md) gives the overview and invariants; [design.md](design.md) describes how the engine behaves around these contracts. When this reference and `@tracker/engine` differ, `@tracker/engine` is the source of truth and the difference is a documentation bug.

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

  // Pure, over the evidence blob its reading kept: the original it holds (the page, post or
  // notes and their comments, never an earlier reading), or null. Digests read originals here.
  original?(evidence: Uint8Array): Original | null;

  // True when each entry is a release of a tool; a digest tells a tool's releases as where it stands.
  readonly releases?: boolean;
}

// truncated: the source kept only the start of the piece or of its discussion.
interface Original { title: string | null; text: string | null; discussion: readonly string[]; truncated?: boolean }

type ReadOutcome<Judgment> =
  | { kind: "document"; document: Document; judgment: Judgment; inputHash: string; promptHash: string;
      model: string; evidenceRef: string | null; usage: Usage | null }
  // The read succeeded and found nothing worth publishing.
  | { kind: "nothing"; reason: string; inputHash: string; promptHash: string; model: string; usage: Usage | null };
```

A source may also mount its own pages on the reader site (such as the Hacker News trend board) and handle write actions (such as the submission form).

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

A page render never writes anything. It gets no model, no fetch, no secrets and no blobs. It builds its markup from `@tracker/ui`'s components, and `toSafeHtml` from `@tracker/ui` is the one function that makes `SafeHtml`. The site serves each page inside the shared layout with the same headers and caching as its own pages, and lists the pages that declare `nav` in its navigation. A page rendered for an identified request is served `private, no-store`, so no cache serves it to anyone else.

### Actions and identity

```ts
// on Source
readonly actions?: Readonly<Record<string, SourceAction<Facts>>>;   // served at /s/<sourceId>/<actionName>, every method but GET and HEAD

export interface Identity { readonly id: string; readonly name: string }   // id never shown, name may be

export interface SourceAction<Facts = Json> {
  readonly accepts: readonly string[];         // request media types it reads; the site refuses others
  handle(ctx: ActionContext<Facts>, request: Request): Promise<Response>;
}

export interface ActionContext<Facts = Json> {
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

- **An action records and returns.** It gets no model and no fetch: reading and judging a link happen in the source's `read`, on the engine's normal path. `propose` works the same way as in `poll`: a new key is stored and its first read is enqueued; a known key changes nothing.
- **The engine builds the context.** The platform passes the engine's `actionContext(source, identity)` and its own `identify` to the site, so the site never touches queues, secrets or store writes directly. GET and HEAD always route to pages; an action path without a page returns 405.
- **One write boundary** runs before every action (from the predecessor's pull request 94) and checks headers before reading any of the body:
  - A request marked `Sec-Fetch-Site: cross-site` returns 403.
  - Any `Origin` header other than the site's own (including `null`) returns 403.
  - A media type not listed in the action's `accepts` returns 415.
  - Form media types that browsers can post without a preflight (`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`) require the site's own `Origin`, which browsers include on every form post. A JSON body requires a preflight that the site never grants, so non-browser clients may omit `Origin`.
  - A body larger than 64 KiB returns 413, counted as bytes stream regardless of the declared length.
- Nothing an action answers is cached. The site sets `cache-control: private, no-store` on the action's own response, a redirect included. A refusal by the write boundary (403, 413, 415) and an action that throws get an empty body with `cache-control: no-store`; a throw is logged and answers 500 without exposing error details to the client.
- **Identity** comes from the platform. If identification fails or returns an invalid value, the request is treated as anonymous (`null`). The Cloudflare and memory platforms identify nobody by default; tests and local runs can pass an `identify` function to the memory platform.

Three ingestion shapes fit this one contract without special cases:

| Shape | Example | How |
| --- | --- | --- |
| Page diff | Changelog pages | `poll` fetches the page, compares with marks in `ctx.state`, proposes one entry per new release |
| Scheduled list | Hacker News, GitHub releases, X accounts | `poll` lists upstream, updates private tracking state, proposes entries when they qualify |
| Reader action | Submissions | No `poll`; an `action` proposes the entry |

Hacker News is the reason `poll` returns nothing and talks to `ctx` instead. A story is tracked and scored for hours before it qualifies, most tracked stories never become entries, and a published story is revised when it runs hotter than when it qualified or its discussion grows. All of that is private to `source-hn`; the engine sees only `propose` and `revise`.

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
// on Source
pulseThreshold?: number; // a reference value on the 0 to 100 pulse scale
```

- `propose` sets `origin` and `figure`, and `revise` may change them. The schemas bound every field. An icon path is plain segments under `/`, with no scheme, host, dot segment, query or fragment.
- `pulse` is outside revisions: it starts no new reading and does not change `version` or `updatedAt`. The store's `setEntryPulse` writes `pulse` alone, so it never makes a concurrent compare-and-set or reading claim fail. An unknown key is ignored.
  - A compare-and-set writes the whole row, `pulse` included. A pulse set while an entry is being read therefore reverts to the one the read claimed, until the next pulse.
- `Source.pulseThreshold` is display only, like the pulse. The timeline then draws every line of the source's entries on the whole 0 to 100 scale with the value as a faint dashed rule, the line grey below it; a source without one keeps each line on its own range, with no rule.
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

Two stores handle structured state, alongside content-addressed blobs.

**Engine store.** Fixed tables that every deployment has, implemented once per platform and held to one contract test suite:

| Table | Key | Notes |
| --- | --- | --- |
| `entries` | `hash(source, key)` | url, title, publishedAt, revision, tags, facts, origin, figure, pulse, status, current outcome, listedAt, the operator's latest re-read request |
| `readings` | `hash(entry, revision, inputHash, promptHash)` | document or the reason there is none, judgment, model, usage; the first reading stored under a key is kept, so a replay is free |
| `verdicts` | append-only per entry | reading id, rule id and version, inputs, outcome, tier, reasons |
| `deliveries` | `hash(entry, output key)` | route, state, attempts, notBefore, expiresAt, dry run, provider message id, and for a delivery a re-read planned again, the reading, the mode and whether it is a new post marked as an update |
| `schedule` | source id | next poll, poll slot claim, consecutive failures |
| `incidents` | subject and stage | open failures for the status page; the subject is the source for polling and reading, the output for delivery, the digest for writing an issue |
| `issues` | `digest:period` | window, publish and stale times, writing state and attempts, the draft of a writer that works in steps, body or the reason there is none, model, prompt and input hashes, usage, send state and attempts, provider message id |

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

## Document vocabulary

Sources write documents from a small closed set of presentation blocks; outputs and the site render blocks and never look at the source.

```ts
interface Document {
  headline: string;
  summary: string;
  blocks: Block[];                 // points | discussion
  links: { source: string; discussion?: string };
  attribution?: string;            // a submitter, an author
}
```

```ts
type Block =
  | { kind: "points"; title?: string; items: { text: string; note?: string; label?: string; mark?: string; strong?: boolean }[] }
  | { kind: "discussion"; summary: string; stances: { label: string; text: string }[] };
```

- A point's `text` is what the source says. Its `note` is the model's reading of that one point, and renderers show it next to that point, never as a comment on the whole entry.
- `label` names a point's kind in the reader's words, such as a changelog's category. Outputs group consecutive points with the same label under one heading.
- `mark` is one pictographic emoji (`⚠️`, `✨`), optionally with a variation selector, a skin-tone modifier or a ZWJ sequence, at most 16 UTF-16 code units; flags, keycaps and text are refused. Outputs show it before the group's heading. A source fills it from its own table, the same in every locale. It is presentation only: the site does not show it, and a document without it renders its headings as plain text.
- `strong` marks a point the reader must act on before the others, such as a breaking change. It is data as well as presentation: a digest may rely on it, as the weekly report does to find a release's breaking changes, so a source sets it only on such points.

The set of sources is open. The set of blocks is closed on purpose: adding a block is a deliberate change to every renderer.

Every link shown to a reader comes from a field the program owns. Model prose is cleaned of URLs and markup before it is stored.

## Linked pages

A source that reads the page an entry links to calls `readLinkedPage(ctx, url, { bytes, timeoutMs, pieceChars })` from `@tracker/engine`; the Hacker News and submissions readers do. It makes one guarded GET, with one additional GET for a verified GitHub PDF viewer. It returns `{ kind, page, reason, status, mediaFamily, bytes, truncated, elapsedMs }`, where `page` is a `PageText` only when `kind` is `page`. Acquisition failures become bounded reasons. An AI pause propagates to the read queue. The reader stops on these signals:

| Signal | `kind` | `reason` |
| --- | --- | --- |
| A refused address or redirect, a timeout, a body over a strict cap, a transport failure | `failed` | `address_blocked`, `redirect_refused`, `timeout`, `too_large`, `unavailable`, `failed` |
| `cf-mitigated: challenge` at any hop, whatever its status | `gated` | `challenge` |
| Any final status outside 2xx | `refused` | `rate_limited` (429), `denied` (401, 403, 407, 451), `http_error` |
| 204, 206 or a partial file | `refused` | `no_content`, `partial` |
| An unsupported media type or a mismatch between the media type and bytes | `unsupported` | `unsupported_type`, `binary` |
| A wall recognized in the markup, even on a 200 | `gated` | `challenge`, `captcha`, `login`, `paywall` |
| An application shell, HTML or text with nothing in it, or a prefix with no readable prose | `unread` | `shell`, `empty` |
| An unverified PDF viewer, absent converter, insufficient lease, or unsuccessful PDF conversion | `unread` | `pdf_viewer_unverified`, `pdf_unavailable`, `pdf_deadline`, `pdf_unreadable` |

HTML is classified by `classifyHtml` from `@tracker/kernel` on the raw markup before any text is taken. A wall needs a structural mark (a challenge script or form, a verification widget, a password form, a paywall flag) or a blocking title, paired with a blocking title or little else to read; a password form or verification widget outside headers, footers, navigation and asides is a wall when no `article` there has text, and so is a subscribe prompt; a sentence of instructions beside it is not an article. A page that mentions a CAPTCHA, or embeds one in a footer or beside a non-empty `article`, is prose, and so is a short genuine article. A shell is exempted only by a finished sentence in an `article` or `main` (a full stop before a space or the end, so `v2.4.1` ends none); a breadcrumb or a JavaScript prompt there is not enough. A shell is an empty mount point with a bootstrap script, or nothing but a JavaScript-only placeholder, with no prose. Only for a complete page with no prose, the article or `main` landmark of a closed `noscript` block is read (`reason: "noscript"`), never one inside a form, script, style or template at any depth; a challenge's `noscript` is never read.

Oversized HTML, XHTML, plain text and Markdown may yield a bounded UTF-8 prefix. The decoder discards an incomplete trailing UTF-8 sequence. A partial HTML page is checked for walls in the raw markup and requires meaningful visible prose after discarding incomplete tags and unclosed script, style, template and comment blocks. A cut within the head may yield `empty`. The default cap is 1 MiB and the timeout is 10 seconds for both readers. `truncated` records whether the body exceeded the byte cap, even if the prefix yields no usable text. When a prefix becomes evidence, the source sets `truncated: true` in the JSON sent to the judge. The field is absent for other evidence.

The optional `PdfText(bytes, timeoutMs)` port returns extracted text or null. The engine supplies it only to reads and checks the AI pause before calling it. Direct PDFs require `application/pdf`, a `%PDF-` header and a complete body within 5 MiB. A complete ungated HTML response at an exact HTTPS GitHub PDF viewer can authorize one credential-free, redirect-refusing request to the matching raw path. The path must use `main`, `master` or a full commit hash, with validated path segments and no query. The same PDF checks apply there, with `application/octet-stream` also permitted. The viewer itself supplies no evidence. Both kinds retain the entry's original link. Successful text is bounded by `pieceChars` and reported as `pdf` or `github_pdf`; failures fall back to other evidence.

The caller logs each attempt once with `logLinkedPage(ctx, url, result, { revision, pieceUsed, fallback })` before the reading is judged: one `linked_page.read` line with `revision`, `urlSha256`, `stage` (the kind), `reason`, `statusClass`, `status`, `mediaFamily`, `bytes`, `chars`, `truncated`, `elapsedMs`, `pieceUsed` and `fallback`; the read's logger adds `job`, `entry`, `source` and `attempt`. The line never holds the URL, its query or any of the body.

## Digests

A digest writes one piece per period from the readings of the entries listed in its window, such as the daily brief and the weekly report. The engine owns the schedule, the issue record, leases, retries and the send; the digest owns what it asks the model and how the answer becomes a body.

```ts
export interface Digest {
  readonly id: string;                                   // "daily", "weekly"; the site serves /d/<id>
  readonly title: Readonly<Record<LocaleId, string>>;    // navigation, archive and issue titles
  readonly schedule: DigestSchedule;
  readonly to?: string;                                  // output key an issue is sent to; absent: site only
  readonly llm?: (deps: LlmDeps) => Llm;                 // its own model client; absent: the deployment's
  write(ctx: DigestContext, input: DigestInput): Promise<DigestOutcome>;
}

export interface DigestSchedule {
  readonly every: "day" | "week";
  readonly weekday?: number;          // ISO weekday the window closes on, for "week" only
  readonly closesAt: string;          // HH:MM in the deployment's time zone
  readonly writeAfterMinutes: number; // after the window closes
  readonly publishAfterMinutes: number;
  readonly staleAfterHours: number;   // past this, a period not yet opened is never opened and an unsent issue is not sent
}

// Every entry listed in [windowStart, windowEnd) that has a document, newest first. release: by
// its source's `releases`.
export interface DigestItem { entry: Entry; document: Document; evidenceRef: string | null; delivered: boolean; release: boolean }

// draft: what the writer's previous step returned, or null on the first step. items: the window's
// items on a first step; empty on a step that continues a draft, which holds what the writer kept.
export interface DigestInput { window: IssueWindow; items: readonly DigestItem[]; draft: unknown }

// The context also reads an original through its source, by the evidence blob a reading kept:
// ctx.original(source, evidenceRef); reads the window again when a writer must start over:
// ctx.window(); and tells the step's last attempt: ctx.lastAttempt, on which a writer keeps what
// it can rather than fail the issue. ctx.llm.object returns { value, model, usage } and, optionally,
// suspect: true when the answer looked cut short and was kept because no later target of the chain
// gave one that did not (each later target also looked cut, failed in any way, or the call's cap
// left it no time); a writer may keep it or treat it as a failure.

type DigestOutcome =
  | { kind: "issue"; body: DigestBody; inputHash: string; promptHash: string; model: string;
      evidenceRef: string | null; usage: Usage | null }
  | { kind: "nothing"; reason: string }    // a quiet period: nothing is published or sent
  | { kind: "draft"; draft: unknown };     // more to do: kept, and written again in a new lease

// Sections of paragraphs; each paragraph links the entries it covers by id.
interface DigestBody { headline: string; lede: string | null; sections: readonly DigestSection[] }
```

A period is named by the local date its window closes on. The engine checks a body against `digestBodySchema`, whose text limits are `DIGEST_LIMITS` (headline 200, lede 2,000, heading 100 and paragraph 4,000 UTF-16 code units), and refuses one that links an entry outside the window. A writer that works in steps checks each text it keeps against these limits as readers will see it, so a body it assembles never fails the check. Every text in a body is what readers see, except the headline, which no page or message shows since each issue is named by its day: the weekly report's section headings are written by its plan in the deployment's language and kept as given, while the plan's English focus and line stay internal. It reads a window in three store calls per page of 100 entries (the entries, `getReadings` and `listDeliveriesOf`), and only on a writer's first step; a later step reads nothing of the window, and its issue's links are checked with one `getEntries`. An output that sends issues implements `digest(message: IssueMessage, ctx)`: the message carries the text, the entry links and the issue's URL, all absolute on the site.

## Platforms and deployments

A platform provides the engine store, source state, blobs, queues, secrets, guarded egress, entry points and optional request identity. A deployment wires these together with explicit imports in two short files: `composition.ts` defines the deployment, and the entry module passes it to the platform adapter alongside the site (which a platform may not import directly):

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
  digests: [daily({ to: "news", closesAt: "07:30", publishAfterMinutes: 30, staleAfterHours: 4 })],
  maintainer: discord({ webhookSecret: "DISCORD_MAINTAINER" }),
});

// worker.ts
export default cloudflare(composition(), { site: createSite });
```

The end-to-end test builds the same composition on the memory platform, so the test cannot drift from what is deployed.

The engine defines what the site receives, not each platform. `SiteParts`, `SiteFactory` and `siteParts(deployment, platform, engine, logger)` live in `@tracker/engine`, and `@tracker/site` checks `createSite` against `SiteFactory`, so a change to what the site needs fails typecheck wherever a platform builds it instead of drifting.

Thresholds and watch lists live in this file, validated per source at build time. Changing one is a commit and a deploy. Two runtime switches, pause AI and pause notifications, are platform variables.

A downstream that runs on another platform adds `platforms/<name>` and `deployments/<name>` and edits nothing else. Root tooling discovers both by glob.

Egress is guarded once, in the engine. `guardedFetch({ transport, resolve })` from `@tracker/engine/egress` implements `GuardedFetch` over a platform's own fetch and its own resolver: each hop's host is resolved and refused unless every address it returns is public (`isPublicAddress`), redirects are followed by hand one checked hop at a time, and one timeout and one byte cap cover resolving, every hop and the body. A platform supplies the transport and the resolver (the Cloudflare platform resolves over DNS over HTTPS); it does not reimplement the rules.

GET callers can opt in with `GuardedFetchInit.page`. A hop marked `cf-mitigated: challenge` ends the request before its redirect target is resolved. Successful text documents can stream up to the smaller of `page.textPrefixBytes` and `maxBytes`, regardless of declared length. The guard cancels upstream on observed overflow and strips `Content-Length` and `Content-Encoding` from this reconstructed response. An exact fit is complete if the stream ends at the cap. Other delivered bodies have a strict `maxBytes` limit, with a further `page.pdfBytes` cap for PDF. Zero disables PDF bodies, so the linked-page reader gets the status and media type without reading a PDF body. The optional `onResult` callback receives `{ finalUrl, truncated, bytes }` when the body completes successfully or the guard discards a marked challenge or disabled PDF body. `finalUrl` comes from the guard's last hop and `bytes` counts the delivered body. Calls without `page` retain strict declared and streamed length checks.
