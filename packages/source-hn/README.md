# @tracker/source-hn

The Hacker News source. It samples the front page, tracks how stories move, decides which ones deserve a reading, reads the story and its discussion, and judges whether it is worth an engineer's time.

```ts
hn({}); // every option has the predecessor's default
hn({ top: 30, productReleases: false, push: { minImportance: 3 } }); // override only what you need
```

The engine sees two calls. `ctx.entries.propose` fires when a story qualifies, and `ctx.entries.revise` fires when a published story deserves a fresh reading. Everything else lives in this package and in its private state: the samples, the title screen's verdicts, the rotation, and the ranked board.

The options are validated when the source is built. An invalid configuration throws `invalid_config` at startup, and unknown keys are rejected.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `pollEveryMinutes` | 5 | Poll cadence. |
| `top` | 30 | Board size: how many front-page stories are ranked and sampled each poll. |
| `trackLimit` | 60 | Stories read per poll, board included. The slots the board leaves go to tracked stories off the board, in rotation. |
| `fetchConcurrency` | 6 | Requests in flight at once, in a poll and in a reading. |
| `windowMinutes` | 30 | The span velocities are measured over. |
| `sampleRetentionHours` | 72 | The oldest sample kept, and the expiry of every row the poll writes. |
| `activity` | `{ baselineVpPerHour: 24, minFactor: 0.5, maxFactor: 1.5, minSamples: 10 }` | The board activity factor (see [Scoring](#scoring)). |
| `heatWeights` | `{ vp: 0.35, vc: 0.25, climb: 0.15, acc: 0.15, points: 0.1 }` | Feature weights in the heat. They must sum to 1. |
| `heatLevels` | `{ h1: 60, h2: 80, h3: 92 }` | Heat thresholds of H1, H2 and H3, in ascending order. |
| `gates.burst` | `{ consecutiveSamples: 2, heat: 60, singleSampleHeat: 80, minPoints: 90, maxAgeHours: 24 }` | G1. |
| `gates.discussion` | `{ vcPercentile: 0.8, minComments: 90 }` | G2. |
| `gates.sustained` | `{ consecutiveSamples: 6, maxRank: 10, minPoints: 225, maxAgeHours: 24 }` | G3. |
| `reference` | `{ vpPerHour: 60, vcPerHour: 40, climbPerWindow: 10, accPerHour: 40, points: 300 }` | The rates each feature is normalized against. |
| `relevance` | `{ coreWeight: 1.25, unrelatedWeight: 0.6, maxBatch: 10, timeoutMs: 60000, blockUnrelated: true }` | The title screen and its effect on heat and gates. |
| `productReleases` | `{ scanDepth: 150, scanPerPoll: 10, minPoints: 40, minComments: 10, maxAgeHours: 12 }` | The first-party product-release scan and gate. Set it to `false` to turn it off. |
| `refresh` | `{ minNewComments: 20, maxAgeHours: 24, intervalMinutes: 180 }` | When a published story is read again. |
| `push` | `{ minImportance: 2, borderlineImportance: 3, borderlineMinHeatLevel: "H1" }` | The `decide` thresholds. |
| `read` | `{ evidenceChars: 36000, maxComments: 16, commentRequests: 60, pageBytes: 1048576, pageTimeoutMs: 10000 }` | The evidence bounds for one reading. |
| `profile` | Topics: AI engineering, coding agents, model releases, developer tools. Products: Codex, Claude, GLM, Antigravity. | What the readers follow. Both prompts include these lists. |

## A poll

1. **List.** Read `topstories.json`. If the list fails, the poll fails. The first `top` ids are the board, ranked 1 to `top`.
2. **Rotation.** List up to `trackLimit` tracked stories in story-id order, starting after the stored cursor and wrapping to the lowest id. The board comes first, and each tracked story off the board takes one of the `trackLimit - top` free slots. A tracked story already on the board takes its turn without a slot. The rotation stops at the first story with no slot left, so that story goes first next time, and every tracked story is read within `ceil(tracked / free slots)` polls.
3. **Scan.** When `productReleases` is on, add the next window of `scanPerPoll` positions below the board, down to `scanDepth`. The window rotates with the poll's time slot, so the whole band is covered every `ceil((scanDepth - top) / scanPerPoll)` polls. A story found this way is watched only if it has a link, is at most `maxAgeHours` old, and has at least `minPoints` points and `minComments` comments. It is skipped if another story already claimed its page's canonical address.
4. **Read.** Fetch every story, `fetchConcurrency` at a time.
   - A story that fails to load is skipped. If every board and rotation story fails, the poll fails, just as when the list fails.
   - A dead, deleted or missing story is dropped from tracking.
5. **Sample.** Append `[time, rank, points, comments]` to each story's row (rank is null off the board), then compute its features and the board's activity factor.
6. **Screen.** Make one `fast` model call for the tracked stories with no verdict under the current title-screen prompt. See [The title screen](#the-title-screen).
7. **Score.** Score each tracked story (see [Scoring](#scoring)), then apply the first rule that matches:
   - The story qualifies: it is proposed and its row moves to `published`.
   - It is off the board and older than `gates.burst.maxAgeHours`: it is dropped.
   - Otherwise its row is written back.
8. **Refresh.** Test every published story read this poll against the refresh rule (see [Refresh](#refresh)).
9. **Finish.** Write the rotation cursor and the ranked board.

### Deadline

The poll stops starting work at `ctx.deadline`, which is the end of the engine's poll claim. It checks before each wave of reads, before each story it observes, before each row it writes, and before each refresh. The title screen's timeout leaves 30 seconds before the deadline for the writes that follow.

Each row is written alone, so whatever a cut-short poll wrote is consistent. A cut-short poll does not write the board. It moves the cursor only past rotation stories whose turn finished, along with every turn before them, so the next poll starts with the first story the cut poll did not finish.

### Proposals

| Field | Value |
| --- | --- |
| `key` | The story id, as a string |
| `url` | The story's link, or its discussion page for a text post |
| `title`, `publishedAt` | As Hacker News gives them |
| `tags` | The relevance label (`core`, `adjacent` or `unrelated`); empty when unjudged |
| `facts` | `storyId`; `heat`, `level` and `gates` at the qualifying sample; `relevance`; `productRelease` (qualified through the product-release gate alone); `points`, `comments`, `qualifiedAt` |

The facts never change afterwards: a refreshed reading is judged against the score the story qualified with. Proposing a key that already has an entry changes nothing.

## Scoring

The scoring is ported from the predecessor and is tested against its own code (see [Fixtures](#fixtures)).

### Features and heat

Each sample's features are measured over the scoring window behind it:

| Feature | Meaning |
| --- | --- |
| `vp`, `vc` | Points and comments per hour |
| `climb` | Ranks gained |
| `acc` | Change in `vp` per hour since the earliest measured velocity in the window |
| `points` | Total points |

The window is at most `windowMinutes` long, but it always keeps at least three samples (or `gates.burst.consecutiveSamples`, if larger), so a story sampled sparsely off the board still measures a velocity. A story's first sample has no velocity.

The heat runs from 0 to 100:

1. Divide each feature by its `reference` rate and clamp the result to 0..1.
2. Combine the results with `heatWeights` and multiply by 100.
3. Multiply by the relevance weight, then cap at 100.

The level is H1, H2 or H3 at `heatLevels`, and null below H1.

### Activity

The activity factor is the nearest-rank P75 of the measured `vp` of the board's stories (published ones included) at zero-based index `floor(0.75 × (n − 1))`, divided by `baselineVpPerHour` and clamped to `[minFactor, maxFactor]`. With fewer than `minSamples` measured stories the factor is 1.

The factor multiplies the `vp`, `vc`, `acc` and `points` references and the three gate volume floors. A floor is rounded, a floor of 0 stays 0, and any other floor stays at least 1. Climb, weights, thresholds, ages and sample counts are not scaled.

### Relevance

The title screen labels a story `core`, `adjacent` or `unrelated`. The label sets the story's weight:

| Label | Weight |
| --- | --- |
| `core` | `coreWeight` (1.25) |
| `unrelated` | `unrelatedWeight` (0.6) |
| `adjacent`, unjudged | 1 |

The weight multiplies the heat, so it also moves the level and the burst gate, and it divides the gate volume floors after activity scaling. With the defaults a `core` story's floors are 72, 72 and 180.

While `blockUnrelated` is on, an `unrelated` story has no gates, and neither has an unjudged one, which waits for its verdict. A model outage therefore never lets an off-topic story through.

### Gates

| Gate | Passes when |
| --- | --- |
| G1 burst | At most `maxAgeHours` old, at least `minPoints`, and either heat ≥ `singleSampleHeat` in one sample or heat ≥ `heat` with a level in `consecutiveSamples` samples in a row |
| G2 discussion | Normalized `vc` ≥ `vcPercentile` and at least `minComments` comments |
| G3 sustained | `consecutiveSamples` samples in a row ranked at most `maxRank`, at least `minPoints`, at most `maxAgeHours` old |
| Product release | A `core` story that the title screen nominated as the maker's own announcement of a major product or material capability, with a link off Hacker News, at most `productReleases.maxAgeHours` old, with at least `productReleases.minPoints` points and `productReleases.minComments` comments, and whose page no other story has claimed |

A story seen only below the board (found by the scan and never on the board since) has no ordinary gates. It can qualify only as a product release.

## The title screen

Each poll sends at most `relevance.maxBatch` unjudged tracked stories to the `fast` model, in poll order (board, rotation, scan), as one call. When the board alone would fill the batch, the last slot goes to the first story seen only below the board. A poll with no unjudged story makes no call.

The call is bounded by `relevance.timeoutMs` and by the time left before the poll's deadline, minus 30 seconds.

- **Stored verdicts.** Each verdict is stored on the story's row with the prompt's hash: the engine's `promptHash` over the system text and the response schema. The story is asked again only when that hash changes. The system text includes the profile, so changing the topics or the products asks every tracked story again.
- **Failures.** Any failure of the call, the engine's `ai_paused` included, is logged and leaves the stories unjudged. Unjudged stories are tracked and asked again next poll, but they cannot qualify while the block is on. A model failure never fails the poll.
- **Published stories.** A published story keeps the verdict it qualified with.

The prompt is the predecessor's title screen as of its pull requests 91 to 93, including the `primary_product_release` nomination and the wording on frontier-lab statements and on security.

## Refresh

A published story is revised (`reason: "discussion_grew"`) when all of these hold at a poll that reads it, on the board or in the scan:

- it is at most `refresh.maxAgeHours` old;
- its last reading is at least `refresh.intervalMinutes` old;
- it has at least `refresh.minNewComments` more comments than that reading saw;
- its entry is `listed`. An entry being read, waiting for a reading, or discarded is not revised.

When `revise` refuses because the entry is being read, the next poll tries again. The revised entry waits as `queued` until it is read, so it is never revised twice for the same growth.

## Reading

1. Read the story item. If it is gone, the outcome is `nothing` (`story_unavailable`) with no model call.
2. Gather the evidence:
   - **The piece.** This is the linked page or, for a text post, its body. The page is read through `ctx.fetch` with `read.pageTimeoutMs` and `read.pageBytes`, and only `text/html`, `application/xhtml+xml`, `text/plain` and `text/markdown` are read. The text of its `<article>` is used, or else its `<main>` or `<body>`, cut to three quarters of `read.evidenceChars`. A page that cannot be read (a blocked or private address, a timeout, an error status, another type, no text) is logged, and the reading goes on from the discussion.
   - **The comments.** The comment tree takes at most `read.commentRequests` item requests, 30 replies to the story, two levels below them, and 800 characters a comment. The reading sends at most `read.maxComments` comments in display order, each at most 1,500 characters, within the remaining budget. On a refresh, the comments the previous reading did not see come first.
   - **The prior reading.** On a refresh, this is the previous reading's summary, points and discussion summary.
3. If there is neither a piece nor a comment, the outcome is `nothing` (`no_evidence`) with no model call.
4. Make one `deep` call. The model writes the headline (null when the title is already in the locale's language), the summary, up to six points with optional implications, the discussion, and the editorial rubric (`fit`, `impact`, `substance`, `evidence`, each 0 to 3). The schema caps every length.
5. Record what the reading saw in state, for the refresh rule and the next reading.
6. If the rubric is not publishable, the outcome is `nothing` (`rubric_not_publishable`). Otherwise the program builds the document.

### The document

- **Headline.** The model's translated headline, or the entry's title.
- **Summary.**
- **`points` block.** One point per item, with its implication as the note.
- **`discussion` block.** The discussion summary and up to four stances. The model chooses each stance's side (`for`, `against`, `context`), and its label comes from `src/labels.ts`, a table over every locale. A stance carries a short quote where the model gave one.
- **Links.** `links.source` is the story's link, and `links.discussion` is its Hacker News thread.

**Quotes are not checked against the comments.** The quote is kept as the model gave it, cleaned like any other text, and a reading is never rejected or changed over a quote. This is the owner's decision (predecessor PR 93).

**Cleaning.** All model text goes through the kernel's `cleanModelText`. A stance or point that cleans to nothing is dropped, and so is a quote. A summary or every point cleaning to nothing is a model slip: the reading fails with the retryable `invalid_response`.

**Hashes.** The `inputHash` is the SHA-256 of the user prompt, which holds all of the evidence. The user prompt is also pinned as a blob, and that blob is the `evidenceRef`. Golden tests pin both prompt hashes.

Model errors, including `ai_paused`, pass through, and the engine puts the reading back. A retryable failure reading the story or its comments fails the reading so that it is retried. A permanent failure on one comment skips that comment.

## Deciding

`decide` is pure. It derives the importance from the rubric and never asks the model for it:

| Rubric | Importance |
| --- | --- |
| Any dimension is 0 | 1 |
| Otherwise | `impact + substance − 1` |
| `fit` 3 and `evidence` 3 (a first-hand development in focus) | One higher, at most 5 |
| `evidence` 1 | At most 3 |
| `fit` 1 (only in passing) | At most 2 |

The rule, `hn.story`, picks the first outcome that applies:

| Outcome | When | Reasons |
| --- | --- | --- |
| `discard` | The rubric is not publishable: `fit`, `impact` or `substance` is 0, or `substance` 1 with `evidence` 0. `read` already returns `nothing` for these, so this only matters when stored inputs are judged again. | `rubric.not_publishable` |
| `timeline` | The story qualified through the product-release gate alone and its rubric is below `fit` 3 with at least 2 in each of `impact`, `substance` and `evidence`. | `product_release.below_floor` |
| `notify` | The importance is at least `push.minImportance`. | `push.importance` |
| `notify` | The importance is at least `push.borderlineImportance` and the heat level at qualification is at least `push.borderlineMinHeatLevel`. | `push.borderline` |
| `timeline` | Otherwise. | `push.below_floor` |

- **Tier.** H3 gives tier 3, H2 tier 2, and anything else tier 1.
- **Reasons.** Every verdict also carries `importance.<n>` and `heat.<level>`.
- **Rule version.** The rule's `ruleVersion` covers the three `push` thresholds.

The anchors in the prompt carry the editorial tuning: what the derivation cannot tell apart is scored apart by the model. A physical-access hardware exploit scores `fit` 1 and `impact` 0, because by the numbers alone a substantive `fit` 1 piece would be sent.

## Tuning

| To change | Edit | Effect |
| --- | --- | --- |
| What gets read | `gates.*` floors, `heatLevels`, `relevance.coreWeight` / `unrelatedWeight`, `productReleases` | New qualifications only. Proposed entries keep their facts. |
| What gets sent | `push.*` | The rule version changes. Stored verdicts are judged again only by the engine's explicit re-judge command. |
| How often a story is re-read | `refresh.*` | Takes effect on the next poll. |
| Cost of a reading | `read.*` | Changes the input hash, so the next reading of an entry is a new one. |
| Who the readers are | `profile` | Changes both prompt hashes: every tracked story is screened again, and the golden tests must be updated. |

A change to either prompt's text or schema shows up as a deliberate diff in the golden hashes in `src/read.test.ts`.

The rubric text lives in `src/prompt.ts` for now. ARCHITECTURE.md puts text that sources share in one place, and the rubric moves there when the submissions source arrives.

## State

All rows live in `ctx.state`. The engine namespaces them by source. Every value is parsed with a schema when it is read. The `track` and `published` rows also expire `sampleRetentionHours` after their last write, as a backstop to the rules below.

| Partition | Key | Value | Written by | Bound |
| --- | --- | --- | --- | --- |
| `track` | Story id, zero-padded to 12 digits, so key order is id order | Title, link, publish time, samples, verdict (label, nomination, prompt hash), `belowBoard` | Poll, with `ifVersion` | Stories seen in the last `gates.burst.maxAgeHours` (24 h) plus one rotation cycle. A story off the board past that age is dropped on its turn, and a dead or deleted story at once. |
| `published` | Story id, padded | As `track`, plus `proposedAt` | Poll, with `ifVersion` | Stories proposed or sampled in the last `sampleRetentionHours` |
| `reading` | `<padded id>:<6-digit revision>` | Revision, time, comment count seen, comment ids sent, summary, point texts, discussion summary | Read | One per reading. Expires an hour after the refresh age (25 h after the story was posted). |
| `url` | SHA-256 of the canonical page address | The story that first claimed it | Poll, create-only (`ifVersion: 0`) | One per story with a link. Expires `sampleRetentionHours` after the story was posted. |
| `meta` | `cursor` | Where the rotation resumes | Poll | One row |
| `meta` | `board` | The latest completed poll's ranked list: id, rank, title, links, points, comments, heat, level, relevance, published | Poll, only when the poll completes | One row, `top` entries |

**Samples.** A sample is stored as the tuple `[at, rank, points, comments]`. A story keeps at most `3 × max(ceil(windowMinutes / pollEveryMinutes), velocity floor) + max(gate sample counts) + 1` samples: 25 with the defaults. That is everything the score of its newest sample and the one before it reads, with one to spare, so dropping older samples changes no score. Samples older than `sampleRetentionHours` are dropped too.

**Steady state.** In a 48-hour simulation with the default configuration, 24 new stories reached the board every hour, which is more churn than the real front page. The state held:

| Partition | Rows | Size |
| --- | --- | --- |
| `track` | ~550 | ~460 KiB (~870 B each) |
| `published` | ~110 | ~80 KiB |
| `url` | ~1,150 | ~80 KiB |
| `meta` | 2 | ~10 KiB |

Reading rows add about 1 to 2 KiB per reading of a story under 25 hours old. Real traffic should land at about half of this.

**The trend page** reads `meta/board` only (see [The trend page](#the-trend-page)).

## The trend page

The source mounts one page, `/s/hn/trend` (`src/pages/trend.ts`), listed in the site navigation. It answers one question: what is on the front page right now, how hot each story is, and what the tracker did with it.

- **Rows.** One per ranked story of the latest completed poll's board (`meta/board`), in rank order: rank, the title linking to the story (or to its discussion for a text post) with a link to the discussion, points, comments, the heat score and level, and the relevance label.
- **Three statuses, kept apart.**

  | Column | Shows | From |
  | --- | --- | --- |
  | Qualified | Qualified, or not yet | The board's `published` flag |
  | Timeline | On the timeline (a link to the entry page), being read, read and not listed, reading failed, or not listed | The entry: `listedAt` first, then its status |
  | Notification | Per delivery row: planned, sending, dry run (not posted), posted, accepted (not confirmed as posted), outcome unknown, failed with its error code, expired unsent, or skipped with the reason. Not planned when there is no row. | The delivery rows. A `sent` row is "posted" only with a provider message id; a dry-run row never is. Rows are named by output when there are several. |

- **Stale.** When the board is older than two poll intervals (`2 × pollEveryMinutes`), a notice says so with the board's time.
- **Empty.** Before the first completed poll, the page says that the board appears after the first one.
- **Reads.** One `get` of the board, then the entry of each qualified story and the deliveries of each entry whose outcome is `notify`, ten at a time: at most `1 + 2 × top` store reads. The page reads no samples.
- **Text.** Every word comes from `TREND_LABELS` in `src/labels.ts`, a table over every locale. A skip reason the table does not know is shown as its code.
- **Layout.** A table on wide screens, one card per story below 48rem (it fits 360 px). The site caches it like its other pages (60 seconds).

## Requests

These counts come from the defaults, not from measured traffic.

**One poll** makes about 1 + `trackLimit` + `scanPerPoll` = 71 Hacker News requests, plus at most one model call. It also makes about 150 to 250 state operations: a get and a put per story read, address claims for new stories, and one list each for the rotation and the published stories.

**One reading** makes 1 story request, at most 1 page request, and at most `read.commentRequests` (60) comment requests, plus one model call.

On a platform that caps subrequests per invocation, lower `trackLimit`, `productReleases.scanPerPoll` and `read.commentRequests` to fit.

## Fixtures

- **`fixtures/series.json`.** A recorded sample series: 22 stories over 24 polls five minutes apart, as a board would rank them. It holds a burst, a discussion that outruns its points, a story sustained near the top, an unrelated and an unjudged hot story, a sparse off-board story, and one older than a day. It also holds the predecessor's features, heat, level and gates for every sample, computed by the predecessor's own scoring code (`fang2hou/ai-news-tracker` pull request 93 head, `bce6527`) with its defaults.
  - `scoring.test.ts` replays the series through this package's scoring, from capped samples, and requires the same numbers.
  - `poll.test.ts` runs it through real polls and requires the same proposals and board heats.
- **`fixtures/api/`.** Hacker News API answers in the shapes recorded from the live API on 2026-12-01 (story, text post, job, dead and deleted story, comment, dead and deleted comment, top stories), with the text replaced.

The tests also carry the predecessor's checks:
- **`editorial-check`:**
  - the gate floors before and after the threshold change;
  - the derivation's boundaries;
  - the PR 91 product-release cases;
  - the PR 92 frontier-lab and security contrasts;
  - the product-release scan scenario, with a rank-149 launch qualifying at 52 points and 28 comments.
- **`hn-tracking-check`:** the rotation windows, the failed poll, and dead, deleted and unreadable stories.
- **`hn-refresh-check`:** the comment threshold, the age limit, and the interval.
- **`hn-deep-check`:** the outcomes of six stories.
