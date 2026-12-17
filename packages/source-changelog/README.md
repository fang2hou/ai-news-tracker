# @tracker/source-changelog

The source that watches product changelog pages and GitHub repositories and turns each new release into a judged, summarized entry. A release is a release wherever it came from: both collectors produce the same entries, read with the same prompt and judged by the same rule.

```ts
changelog({
  watch: [
    page("claude-code", {
      label: "Claude Code",
      pageUrl: "https://code.claude.com/docs/en/changelog",
      fetchUrl: "https://code.claude.com/docs/en/changelog.md",
    }),
    page("antigravity", {
      label: "Antigravity",
      pageUrl: "https://antigravity.google/docs/changelog",
      fetchUrl: "https://antigravity.google/docs/changelog.md",
      surfaces: ["Antigravity App", "Antigravity CLI"],
    }),
    page("chatgpt", {
      label: "Codex",
      pageUrl: "https://learn.chatgpt.com/docs/changelog",
      parser: "openai",
    }),
    github("openai/codex", { label: "Codex", icon: "/assets/icons/openai.png" }),
    github("google-gemini/gemini-cli", { label: "Gemini CLI", strategy: "releases" }),
  ],
  pollEveryMinutes: 30, // default
  freshHours: 168, // default: how long after its date a release is news
  minRevisionChars: 200, // default: how much of a known release's notes must change to read it again
  dateWindowDays: 14, // default: how far back a dated page is searched for entries published late
  githubTokenSecret: "GITHUB_TOKEN", // optional: the secret holding a GitHub token
});
```

The options are validated when the source is built; an invalid configuration throws `invalid_config` at startup. Product ids are slugs, unique within the source, and become the entry's tag. Page and fetch URLs must be public `https` addresses. A repository's `owner/name` in lower case is its entries' tag, and is listed once.

## What it watches

| `parser` | Pages | Releases are | Ordered by |
| --- | --- | --- | --- |
| `markdown` (default) | Claude Code, Antigravity (their `.md` twins) | A `##`–`######` heading or a whole bold line that starts with a version, dated by a "November 30, 2026" line within its first five lines. A `##` heading without a version names a surface and ends the previous release's notes. | Stable version (`x.y` or `x.y.z`) |
| `openai` | ChatGPT and Codex (HTML) | Each `<li id=… data-product=…>`, dated by its `<time>`, titled by its `<h3>`; notes are its `<article>` as Markdown | Date, with the anchors seen in a trailing window |
| `rex` | Rex Terminal (HTML) | Each dated macOS release, keyed by its version anchor, with its notes converted to Markdown | Date, with the anchors seen in a trailing window |
| `rex-ios` | The same page | The same, for the stable iOS releases only (a version with a suffix such as `-preview.<build>` is skipped unread); watch it as its own product so its version has its own panel row | Date, with the anchors seen in a trailing window |
| `cursor` | Cursor (the RSS feed `https://cursor.com/changelog/rss.xml`, not the HTML page, which shows five posts at a time) | Each `<item>`, keyed by the slug of its `/changelog/<slug>` address, dated by `pubDate`, titled by its `<title>` (prefixed `Cursor: ` unless it already names Cursor), with `content:encoded` as Markdown and its escaped image and video paragraphs dropped. A post has no version, so it has no figure and no panel row. The feed's markup is checked as a whole (XML comments are dropped, CDATA is read as the notes, every element must close in order, posts sit directly in the channel), and an unclosed or stray element, a document that is not RSS or is cut short, a `pubDate` that is not an RFC 822 date that exists (31 Feb fails rather than rolling over), a link outside `/changelog/` or a repeated address fails the page. Entries link to the changelog page, not to the post's own address, because a page document's link is always the watch's `pageUrl`. | Date, with the anchors seen in a trailing window |
| `generic` | Anything else | A heading or bold line of any level that starts with a version, or failing that a `2026-11-30 Product 1.2.3` line; HTML is read as Markdown first | Position on the page |

`surfaces` limits a page to the named `##` surfaces; empty follows every surface. A watched surface that disappears from the page, or a page with no releases at all (a maintenance page), fails that page with `invalid_response` and leaves its state alone.

## How "new" is decided

Each product surface keeps a small record in source state, never the full list of releases it has seen.

- **`version`:** a high-water mark, the highest stable version seen. A release is new when its version is above it. A re-ordered page or an edited label (`v2.1.332 (notes updated)`) changes nothing, and prereleases never move the mark.
- **`position`:** a high-water mark, the newest release's label. Releases above it on the page are new. If the marked release has left the page, only the newest is offered.
- **`date`:** a trailing window rather than a high-water mark, because vendors publish dated notes a day or two late and a release tracker must not silently miss one. The record holds:
  - the cold-start cutoff: the newest date on the page at the first poll;
  - every anchor seen with a date inside the last `dateWindowDays` days (default 14), with its date.

  An entry is new when its date is on or after both the cutoff and the window's start and its anchor has not been seen, wherever it sits on the page. An entry dated before the window or before the cutoff is never announced.

  On each poll, anchors older than the window are dropped from state, and at most 500 are kept, newest first. An anchor dropped by that cap is proposed again if it is still on the page, and proposing a release that already has an entry changes nothing.

  An entry's identity is its anchor, so a changed title or changed notes never make it new again. A notes change can still revise it (see below).

A release that drops off the page and comes back is below the mark, or its anchor is still in the window, or it is dated before the window. In every case it is never new again, and the state does not grow with the page.

- **Cold start** (no mark for a surface): the mark is recorded and only the newest release is proposed, and only when the page dates it. If that release is already old, `decide` puts it on the timeline. An undated newest release could be years old, so it is not proposed.
- **Unchanged page:** the stored page hash covers the body, the parser and the surfaces. When it matches, nothing is parsed, except for the one-time Rex latest-row correction below. Changing `surfaces` therefore re-reads the page, and a newly watched surface starts cold.
- **Rex latest-row correction:** when a stored panel row explicitly names a non-macOS Rex release, the next poll replaces it with the newest dated macOS release whose version fits the panel, even if the page hash is unchanged, without creating or sending an entry. Rows without an identifiable platform and releases whose versions do not fit are left alone.
- **Proposals:** one entry per new release, oldest first. The key is `page/<product>[/<surface>]/<version, anchor or label>`, which is stable and independent of the notes. The facts are the product, surface, version, marker, the blob reference and SHA-256 of the normalized notes, and `seenAt`.
- **Revisions:** a known release whose notes changed by at least `minRevisionChars` (the span between the common prefix and suffix, compared with the notes the entry last stored) is revised. It must still be fresh: within `freshHours` of its date, or of `seenAt` when undated. Only releases dated inside the window, or the marked release on an undated page, are looked up. The revision keeps `seenAt`.
- **Marks advance last.** The marks and the page hash are written once per page, with `ifVersion`, only after every proposal succeeded and every `revise` was accepted. A failed proposal or a busy entry leaves the state as it was, so the next poll finds the same work again. Re-proposing a release that already has an entry changes nothing.
- **Isolation:** pages are polled in turn. A failing page is logged and does not stop the others. After the rest have run, the first failure is thrown again with its code (and so its kind), and `details.products` lists every product that failed. Pages the deadline leaves out wait for the next poll.
- **HTTP errors:** 429 is `rate_limited`, 5xx is `upstream_unavailable`, and any other non-2xx is `upstream_rejected`. Bodies up to 16 MiB are accepted, because the ChatGPT page alone is over 5 MB.

## GitHub projects

Any repository is watched by one line, with no code per project:

```ts
github("owner/name", { label?, strategy?, prereleases?, tagPrefix?, changelogPath?, icon? })
```

| Option | Default | Meaning |
| --- | --- | --- |
| `label` | The repository's name | The product name in titles. A release whose own name already contains it keeps that name. |
| `strategy` | `releases` | How releases are collected (below) |
| `prereleases` | `false` | Whether prereleases count. Excluded prereleases are still recorded as known, so turning the option on never announces old ones. |
| `tagPrefix` | None | Only releases whose tag starts with it count, for a repository that publishes several components' releases (OpenCode's `v2.5.1` beside `process-daemon-v0.6.1`). Only the `releases` strategy takes it. With a prefix, a repository with no releases at all is not read as tags or the changelog file, which know nothing of the prefix. Applied before the stable-release completion below, so `releases/latest` supplies the newest stable release only when it carries the prefix too. |
| `changelogPath` | `CHANGELOG.md` | The changelog file for `tags` and `changelog` |
| `icon` | None | The project's icon: a path on the reader site such as `/assets/icons/openai.png`. Unset shows the generic tile. |

**Strategies:**

| Strategy | Releases are | Fallback |
| --- | --- | --- |
| `releases` | GitHub Releases, newest 20. Drafts are ignored until published. When prereleases do not count and the list holds only prereleases (Codex ships several alphas a day), `releases/latest` supplies the newest stable release. | A repository with no releases at all is read as `tags`, and one with no tags either as `changelog`. These are the predecessor's fallbacks. An empty release list keeps no ETag, so a first release is noticed on the next poll. |
| `tags` | Tags, newest 20, each with its section of the changelog file (`## 1.2.3` or `## [v1.2.3] - 2026-11-30`, matched without a leading `v`). A tag with no section has empty notes, and reads as `nothing` without a model call. A tag with a semver prerelease suffix is a prerelease. | No tags: the changelog file is read as `changelog` |
| `changelog` | The version sections of the changelog file. A date in the heading dates the release, and a `-suffix` marks a prerelease. | None. A missing file fails the repository with `not_found`. |

**New versus known:**
- A release is identified by its tag (or its version in a changelog file). The entry key is `github/<owner>/<name>/<tag>`.
- Each repository keeps a bounded record of up to 100 known tags in source state.
- A listed tag that is not known is new.
- The first poll records every listed tag and proposes only the newest eligible one, and only when it is dated. Tags and undated changelog sections are not proposed on a first poll.
- A known release still within `freshHours` whose notes change by at least `minRevisionChars` is revised, exactly as on pages. A release whose stored notes were empty (a tag proposed before its changelog section was written) is revised as soon as notes appear, whatever their length.
- The record and the ETags are written only after every proposal succeeded and every revision was accepted.

**Requests:**
- **Conditional requests:** every request goes through `ctx.fetch` with the ETag stored for it (`if-none-match`). An unchanged repository answers 304 and nothing else happens. An ETag that is not a quoted entity tag (such as an empty one or `*`), or is longer than 512 characters, is not kept, and that resource is asked unconditionally next time. A stored one that is not an entity tag, kept before this check existed, is not sent back either, so the next answer replaces it.
- **File content:** a changelog file is fetched as raw content (`application/vnd.github.raw+json`).
- **Token:** with `githubTokenSecret`, the token is read from secrets and sent only as an `authorization` header, with `redirect: "error"`, so a renamed repository's redirect fails instead of carrying the token elsewhere. The token is never logged and never put in an error. Without a token, requests are unauthenticated and redirects are followed.

**Rate limits.** The source never plans to spend more than half of GitHub's hourly allowance:
- **Requests per run:** each run may start repositories until it has made half the hourly limit (60 unauthenticated, 5,000 with a token) times its share of an hour (`pollEveryMinutes / 60`, at most 1), between 1 and 300. Unauthenticated, polling every 30 minutes, that is 15 requests a run; polling once a day, 30. A repository already started finishes its two or three requests, so one that needs more than the share still completes.
- **Rotation:** repositories past a run's share wait for the next run, which starts with the first one left over.
- **Rate-limit answers:** a 429, or a 403 with `x-ratelimit-remaining: 0`, `retry-after`, or a rate-limit message, is a rate limit. So is a remaining allowance below a quarter of the limit. GitHub then stops for this run, and the reset time (`retry-after`, else `x-ratelimit-reset`, else 15 minutes) is stored, rounded up to whole milliseconds and held between a minute and an hour, since GitHub's limits reset within the hour. Later runs skip GitHub until it passes. Pages carry on, and a rate limit is not a source failure.
- **Failures:** a repository that fails (not found, renamed with a token, private, any HTTP error) does not stop the others. The poll's error names it in `details.products`, the same way a failed page is named.

**Adding a project:** one `github("owner/name")` line, with a `label` when the repository's name is not what readers call it. Use `strategy: "tags"` for a project that tags without writing release notes but keeps a changelog file, and `strategy: "changelog"` for one that only keeps the file. Unauthenticated access shares GitHub's 60-requests-an-hour limit per address, so a deployment on shared infrastructure should set `githubTokenSecret`; any token with public read access is enough.

## Reading

- The evidence is the release's normalized notes, from the blob, cut to 48,000 characters in the prompt. `inputHash` is the SHA-256 of the notes (equal to `facts.notesHash`). `promptHash` is the engine's `promptHash` over the system text and the response schema.
- The system text is eight tagged sections, in this order: `<role>`, `<grounding>`, `<selection>`, `<grouping_and_classification>`, `<fields>`, `<examples>`, `<style>` (markup and link rules, natural-output and anti-translationese rules, `PLAIN_PROSE` from `@tracker/editorial` and the locale's `writingRules`) and `<final_constraints>`, a short recap of the hardest rules that closes the prompt, because the start and the end of a long prompt are the parts a smaller model holds best. Per-release data goes in the user prompt. A golden test pins the prompt hash.
- **Who it writes for:** an engineer who uses the tool every day, in an organization that runs it on an enterprise plan with administrators who manage it. The job is the shared `BRIEF` from `@tracker/editorial`: what changed and what it means for this reader, leaving out the vendor's reasons, background, implementation detail and full option lists, which the card's link to the notes keeps. The prompt asks for the changes that reader would use, set or be hit by, judged by what they do rather than by how prominently the notes state them: new commands, options, settings, hooks and shortcuts, moved defaults and workflows, and fixes for bugs that lost work, data or settings or broke a common daily task. A platform- or editor-specific change passes the same tests and names its platform. A change only an enterprise plan or an administrator can turn on or enforce qualifies for consideration when it changes what people in the organization can do, must do or are stopped from doing. The point says who sets it, as the notes do, with no label in front. Before answering, the model drops every point for which it cannot say what the reader would do, set or no longer run into. Renamed labels and menu items, reworded messages, output fields, changes that hold only for one cloud provider, Git host or unusual setup, internal refactors, tests, build tooling, dependency bumps, telemetry plumbing, cosmetic glitches, rare edge cases and SDK-only changes are left out. When notes end with a raw list of merged pull requests, points come from the curated list only, and the raw list is read only to catch a protected change the curated list leaves out: a title counts only when it plainly states a breaking change, the removal of something users invoke, or a step users or administrators must take, judged on its merits like any other protected point, so a `!` or BREAKING marker on an internal change does not qualify, and nothing else is read into PR titles.
- **Insights:** a point's `implication` is the model's own reading of that change, printed under it with a label saying so. It says what a daily user would not see from the point alone: a workaround or tool it replaces, work it stops losing, a trade-off or risk it brings, or how a team shares or reviews work. It states a consequence and never tells the reader what to do: a required step, flag, wrapper or configuration requirement stays in the point's text. A breaking change or a changed default carries one when it has a consequence beyond its text, such as what else it breaks or what has to migrate, and so does a new capability or fix whose consequence reaches beyond its text; when the point already states the full effect and any action to take, null wins, even for a breaking change; a convenience, a moved control, merged steps or information shown in a new place speaks for itself and has null, and a reading keeps at most two, on no more than half of its points, and a minor release usually none. The plain-prose rules govern its wording, not whether it is written. The facts the notes state that survive condensing, a required caveat, warning or step included, go in the point's text and never in the insight, which holds only the unstated practical consequence, and the insight never says how something worked before unless the notes do. A fix gets one when its consequence goes beyond its text (a failure that no longer needs a workaround, work no longer lost), and a routine fix whose text tells the whole story gets null. The prompt shows insights and cases that must be null, including the point turned around into what the reader no longer has to do, and the insight states its consequence directly, with no meta-framing opener such as "This means". An exception-only rule with mostly counter-examples left the field null on nearly every Orca point in production; the rule that followed made every new capability carry one and put an insight under more than half of the points in production, many of them restating the point.
- The model returns an impact from 0 to 3, first, then a summary and points (category, protected, text and implication). Impact 1 is minor (small additions, narrow options, routine fixes, nothing changed by default), 2 notable (a capability readers will adopt or a default or workflow they will notice, nothing breaking), and 3 a breaking change, a required migration or administrator step, or a major workflow shift. The impact sets the most ordinary points the reading may have, as a ceiling and not a target: one or two at impact 1, three at impact 2 and five at impact 3; a typical release needs two or three and a large one four or five. A point is protected when it is a breaking change or a required action (a step the notes say the reader or an administrator must take), and the model sets `protected` on it apart from its category: every `breaking` point is protected, and a required action that breaks nothing keeps its own category (`new`, `change` or `fix`) and is protected. An item under a Breaking or Removed heading is protected when it affects something users or administrators invoke, configure or rely on, even when a replacement exists; the removal of something internal, such as a CI-only flag, is dropped like any other internal change, and a kept Breaking or Removed item is still `breaking`. Two protected changes that can fail independently are two points even when they concern the same feature. Protected points are not ordinary points: each is its own point on top of the ceiling, never merged, dropped or counted against it, including on enterprise and self-hosted setups, so a release with many breaking changes still keeps its ordinary points. A point is marked protected only on its own merits, never to keep it. A required step sits in the first sentence of its point, after a semicolon, or opens a point of its own, never in a second sentence, which cleaning drops first; it keeps the setting, flag or command, or the page or menu where the switch lives, that makes it possible to follow. One narrow exception lets one ordinary point pass the ceiling: when more changes of the second tier below clear the bar than it leaves room for, one more is kept, and only a change that alters how most daily users of the product work, such as a new mode, command or workflow across the product, never an option, binding, integration or plan-specific feature, so an impact-2 release keeps at most four ordinary points and an impact-3 release six; the impact is never raised to make room. Within a tier, a change that reaches most daily users comes before one that reaches a single platform, editor, plan or mode, and then the one the notes lead with. The ordinary candidates are ranked by a survival priority, and a cut takes them from the bottom: first unprompted default-behavior changes a daily user notices without touching a setting; then major new capabilities, clear workflow and UX improvements and administrator policies that change what people can or must do; then fixes for a failure that blocked normal use (such as a regression that made every request fail), lost data or corrupted files or settings, which outrank every change in the last tier, telemetry and logging options included, and when the ceiling binds, a fix for a regression that blocked normal use for most users takes a slot ahead of the lowest-ranked change in the tier above; and narrow or setup-specific fixes and minor options last. Production readings ran to ten points and more whatever the release, and a scale named in prose alone did not hold. The summary is one sentence, and it stands alone in lists: the single change that matters most, with a second clause only for one that is truly co-equal and never a list of three or a trailing "and fixes several bugs", in a short clause naming the feature, command or setting and what changed, without saying how they rank, and with conditions, steps and option lists left to the points; it does not repeat the product or the version, which the headline carries. A point holds one change, or several changes to the same feature and the same category, led by the main one with the others named briefly; items of different categories are never merged, even for one feature, so a change and a fix, or a new item and a change, are separate points; points never join changes to different features with a semicolon or a chain of commas, and each such change is its own point or is dropped (a semicolon may only add a caveat, step or setting for the same change), except that several fixes that each clear the bar only narrowly may share one `fix` point naming each in a few words; a breaking change is always its own point. Each point is one short sentence saying what is different now, keeping the name, command, setting or default the reader needs to find or use it and leaving secondary flags, options and conditions to the notes, with a second sentence only when the reader needs it to use, set or safely adopt the change (a caveat, a warning or a required step), so length comes from condensing, not from the cut below. Importance decides what is kept and which point opens, not the order of the rest: the points are arranged for reading, opening with the change that matters most, keeping related features together and ending with the least important kept change. The bar keeps only what a reader would regret missing: breaking changes, steps administrators must take, new capabilities, changed defaults or workflows, fixes for lost work, data or money, and other changes readers clearly notice in daily use. Small refinements, narrow options, occasional annoyances and fixes for one platform, editor, terminal, keyboard layout or uncommon setup are left out unless the release has little else. The prompt tells the model that a list longer than its impact allows means the bar is too low. `MAX_POINTS` (10) bounds a runaway answer and the prompt never names it; the schema allows twice as many, as it does for the prose fields, so an answer that runs over is cut to its first points rather than refused. Length caps are part of the schema. The prompt asks each prose field for a length from `BRIEF_LENGTHS` in `@tracker/editorial` and names its character limit (`PROSE_LIMITS` in `src/prompt.ts`) beside it with `hardLimit`, so the model writes within what cleaning keeps instead of losing a required step to the cut; the schema allows twice those limits, because a provider that decodes against the schema closes a string at its `maxLength` mid-word. Lengths are counted in code points, as zod counts them. Cleaning then holds the field to its length by dropping whole trailing sentences, a last-resort guard the prompt's condensing rules are meant never to reach, never splitting a code span, so a field that runs long never ends mid-clause. When even the first sentence is too long, a complete one is kept whole, and a fragment with no end of its own (one a length bound cut off) is cut at its last space or clause mark and ends with `…`.
- **The document:**
  - The headline is the entry's own title ("Claude Code 2.1.333").
  - The summary is next.
  - Then comes one `points` block titled 何が変わるか, 有哪些变化 or What changes (from `src/labels.ts`), keeping every protected point (and every `breaking` one, even without the flag) and the model's first other points up to `MAX_POINTS`, so the cap never removes a protected point, and then ordering them breaking, new, change, fix (the model's order within each). Each point's label is its category's name and its note is the model's insight. A bullet is first split into its independent changes, so that its opening verb never swallows a distinct addition or fix stated later in it. The category is then decided in this order, apart from whether the point is protected: a change that stops working, is removed or needs migration is `breaking`, whatever its heading; a specific section heading (Breaking or Removed, Added, New or Features, Changed or Updated, Fixed, Bug Fixes or Fixes) decides the rest and outranks the item's own wording, so a fix worded in the present tense under Fixed is still `fix`. With no specific heading (none, or a generic or mixed one such as Improvements or New in this release) the item is judged: one that corrects broken, unintended or regressed behavior is `fix`, never `change`, whatever its leading verb; otherwise the leading verb decides (Added or Enabled is `new`, Changed or Updated is `change`), and when it does not settle it, a capability that did not exist before is `new` and a deliberate adjustment of a default or workflow is `change`. A new capability stays `new` and a bug fix stays `fix`, never `change`. Items merge into one point only when they share the feature and the resulting category. A breaking point is marked `strong`, so its label reads before the others; no other point is.
  - `links.source` is the watched page, or for a GitHub release its release page (`/releases/tag/<tag>`, or the changelog file for the `changelog` strategy).
- **Language:** the closing constraints end with `outputLanguage` from `@tracker/editorial`. Outside English it asks the model to check every English word outside backticks before answering, keeping product, model, company and on-screen UI names and standard acronyms such as API, CLI and MCP; in English it only names the language. The notes and the prompt are in English, and with only the locale's writing rules some readings came back wholly in English.
- **Cleaning:** all model prose goes through `cleanModelText` from `@tracker/kernel`, which removes URLs, links, mentions, markup and citation markers.
- **The `nothing` outcome:** impact 0, or no points at all, in two answers in a row. A `nothing` reading is final: the release is discarded and read again only if its notes change. Models give that answer now and then to a release with plenty to report (Orca 1.4.312 was discarded on one such answer, and replays of the same prompt found eight points), so a first `nothing` answer is asked again with the same prompt, logged as `changelog.nothing_rechecked`. A second `nothing` answer is the outcome, with both calls' usage; a second answer with points is read as usual, logged as `changelog.nothing_overturned`; a second call that fails fails the read, which is retried like any model failure rather than discarded. Both calls share the read's deadline, so a deployment's read lease must hold two whole model chains for the second to get its full time (the personal deployment's does).
- **A model slip:** if the model returned points but cleaning leaves no summary or no point, the read fails as `invalid_response` (retryable). It is read again rather than stored as `nothing`.
- **Empty notes** (a tag with no changelog section): `nothing` with the reason `no_release_notes`, without a model call.
- **Errors:** model errors pass through unchanged. Missing notes are `not_found`.
- **The original.** The `evidenceRef` is the notes blob, and `original` gives a digest those notes as the release's text, with no discussion.

### Labels

Reader-facing terms that only this source uses live in this package (`src/labels.ts`), not in `packages/locale`. The record is typed over the engine's `LocaleId` and the category list, so a missing locale or category fails typecheck, and the label is picked by `ctx.locale.id`. A new source should follow the same convention, so that adding a source never means editing the shared catalog.

## Presentation

What the reader site shows for an entry, without knowing it is a release:

- **Origin:** a page's `label` ("Claude Code") or a repository's `owner/name` ("openai/codex"). Its icon is the `icon` option on `page(...)` or `github(...)`, a path on the reader site; unset is the generic tile. A revision carries the current origin, so a changed label or icon reaches the entry with its next revision.
- **Figure:** the release's version without a leading `v` ("2.1.333", "0.172.0"), when the collector knows one and it fits in 16 characters. A nightly such as `0.73.0-nightly.20261201.g60f8082b1` has none.
- **Filter label** (`title`): リリース, 发布, Releases.
- **Points heading:** 何が変わるか, 有哪些变化, What changes.
- **Why it was selected** (`explain`): a reason row and an impact row, from this package's own labels (`src/labels.ts`). A stale release's verdict names no impact, so its impact comes from the judgment the rule read. A reason or input this rule does not know is left out.

| Row | ja | zh-CN | en |
| --- | --- | --- | --- |
| Reason label | 理由 | 原因 | Reason |
| `release.fresh` | ウォッチ中ツールの新バージョン | 关注的工具发布了新版本 | A new version of a watched tool |
| `release.undated` | ウォッチ中ツールの新バージョン（ページに日付の記載なし） | 关注的工具发布了新版本（页面未注明日期） | A new version of a watched tool; the page gives no date |
| `release.stale` | 公開からしばらく経って見つかったリリース | 发布已久，过了时效期才发现 | Found only after its freshness window had passed |
| Impact label | 影響の大きさ | 影响程度 | Impact |
| Impact value | `{impact} / 3` | `{impact} / 3` | `{impact} / 3` |

The impact row also carries `meter: { value: impact, max: 3 }`, which the entry page draws as three segments; the value above stays its text.

- **Timeline panel** (`panels.timeline`): titled ウォッチ中のツール, 关注的工具 or Watched tools. It lists observed watched tools, newest first, with each watch's current label and icon, the latest version seen, and when it was seen. A watch without an icon uses the generic tile. It is left out until a release with a figure has been seen. It says how many tools it shows (「{count} 件」, 「{count} 个」 or "{count} tracked"). A row opens its release's entry page when the timeline lists that entry with a document. When it does not (the release is not read yet, its read failed, or it was read as `nothing`, such as a build whose notes only say "bug fixes"), the row still shows the latest version, opens the newest of its earlier releases that has a listed document, and says so under the row (暂无要点 · 查看 {figure}, 要点なし · {figure} を表示, No summary · opens {figure}). With no such release it links nowhere. The markup is `figureList` from `@tracker/ui`.
  - The poll keeps one row per watch in the `latest` partition: the figure, the entry's key, the release date and `seenAt`, and `earlier`, up to five releases recorded before it, newest first by date (or by `seenAt` when undated). Rows written before the key was kept have none and link nowhere. The partition holds at most one row per watch ever configured.
  - A row written before `earlier` was kept gets it on the watch's next poll, once, so the fallback works without waiting for the next release (`changelog.latest_healed`). It is filled from the entries of up to 20 of the watch's most recent releases the poll already knows, newest first, skipping the row's own and any without an entry: for a repository, its known tags, with no extra request; for a page, the page as fetched, parsed even when it is unchanged, with each release identified as the poll keys its entry (by stable version on a version-ordered page such as Antigravity's `Antigravity App v2.36.0` heading, by the parser's marker otherwise: `identifiedReleases` in `src/marks.ts`, the same function the poll's diff uses). A page that parse rejects leaves the row as it was and the poll goes on (`changelog.latest_heal_skipped`). When none of those releases has an entry the row is not written, so a later poll tries again; a row that has `earlier` is not filled again.
  - The row is written when a new entry with a figure is proposed, and the release it replaces joins `earlier`. An older release published late (dated before the recorded one) does not replace it and joins `earlier` instead, in date order.
  - A watch removed from the configuration keeps its row, but the panel no longer shows it.

## Deciding

`decide` is pure:

- A release seen (`facts.seenAt`) within `freshHours` of its release date is `notify`. The tier is 3 for impact 3, 2 for impact 2, and 1 otherwise. The reasons are `release.fresh` and `impact.<n>`.
- An undated release is `notify` with `release.undated`.
- A release seen later is `timeline` with `release.stale`.
- The rule is `changelog.release`, versioned by `ruleVersion` over `freshHours`.

## Adding a product

When an existing parser reads the page, adding it is one `page(...)` line in the deployment: an id, a label, the page URL, a lighter `fetchUrl` if the site serves one, and `surfaces` or `parser` when needed. A page in a new format needs a parser in `src/parsers/` (`parse(text) => Release[]` with an `ordering`), its name in `PARSER_NAMES`, a saved fixture, and tests.

A GitHub project is one `github(...)` line: see [GitHub projects](#github-projects).

## Fixtures

`fixtures/` holds copies of the real pages, fetched on 2026-12-01 and trimmed:

- `claude-code.md`: the header and the three newest releases.
- `antigravity.md`: the introduction and the three newest releases of each of the five surfaces.
- `chatgpt-2026-12-17.html.txt`: five entries of the live page fetched on 2026-12-17 (the 12-14 general post, CLI 0.177.1, the 12-10 app and mobile entries and the 12-08 app entry), scripts and SVGs removed, for the legacy Codex panel row.
- `cursor.rss.txt`: the channel header and three posts (`build-live-apps`, `agent-sdk`, `origin-app-marketplace`) of the real feed, fetched on 2026-12-12 and trimmed to posts from before 2026-12-01.
- `claude-code-bug-fixes-only.md`: the real page of 2026-12-17 from its title to 2.1.349, under two builds (2.1.350 and 2.1.351) whose notes only say "Bug fixes and reliability improvements".
- `chatgpt.html.txt`: the November list. The `<head>` is reduced to its title, scripts and SVGs are removed, and six entries are kept. Two very large CLI entries (`github-release-452122665` and `github-release-449494076`) are dropped for size. The `.txt` extension keeps the formatter away from it.

`fixtures/github/` holds GitHub REST answers recorded on 2026-12-01, with `assets` emptied and `author` removed:
- `gemini-cli-releases.json`: stable releases and nightlies mixed.
- `codex-releases.json` (ten alphas) and `codex-release-latest.json` (the stable release behind them).
- `claude-code-tags.json` and `claude-code-CHANGELOG.md` (the four newest sections).
- `orca-release-v1.4.312.json`: `stablyai/orca` v1.4.312, fetched on 2026-12-17, with the body production stored and read on 2026-12-16 (its SHA-256 is the entry's `notesHash`), since the release was edited afterwards.
- `not-found.json`.

The poll tests also carry the predecessor's synthetic cases: a re-ordered page, a version gap, an older-only page, a missing surface, and the ChatGPT edited, recent and no-entry pages.

## Offline

`src/offline.ts` holds this source's stand-ins for end-to-end tests and local runs without a network: `offlineRelease(prompt, locale)`. A model answer is written in the given locale, says it is an offline reading, and fits this source's response schema (its test checks every locale); a prompt that is not this source's gets `null`. A deployment combines them into one model with `answeringLlm` from `@tracker/engine/testing`.
