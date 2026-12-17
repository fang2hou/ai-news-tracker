# @tracker/source-hn

The Hacker News source. It samples the front page, follows how stories move on it and after they leave it, decides which ones deserve a reading, reads the story and its discussion, and judges whether it is worth an engineer's time.

```ts
hn({}); // source defaults
hn({ top: 30, productReleases: false, push: { minImportance: 3 } }); // override only what you need
```

The engine sees two calls. `ctx.entries.propose` fires when a story qualifies, and `ctx.entries.revise` fires when a published story runs hotter than its entry's facts or its discussion grows. Everything else lives in this package and in its private state: the samples, the title screen's verdicts, and the ranked board.

The options are validated when the source is built. An invalid configuration throws `invalid_config` at startup, and unknown keys are rejected.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `icon` | None | The icon beside the source's entries: a path on the reader site, such as `/assets/icons/ycombinator.svg`. Unset shows the generic tile. |
| `pollEveryMinutes` | 5 | Poll cadence. |
| `top` | 30 | Board size: how many front-page stories are ranked and sampled each poll. |
| `followLimit` | 100 | Stories that left the board and are still followed, at most 100 (one page of the search API). See [Following](#following). |
| `bulk` | `{ maxStaleMinutes: 20 }` | Read the board, the followed stories and the scan from the [search API](#reading-hacker-news). A board story whose search data is older than `maxStaleMinutes` is read from the official API. Set it to `false` to read the board from the official API alone: then nothing is followed off the board and the scan does not run. |
| `fetchConcurrency` | 6 | Official API requests in flight at once, in a poll's fallback and in a reading. |
| `windowMinutes` | 30 | The span velocities are measured over. |
| `sampleRetentionHours` | 72 | The oldest sample kept, and the expiry of every row the poll writes. |
| `activity` | `{ baselineVpPerHour: 24, minFactor: 0.5, maxFactor: 1.5, minSamples: 10 }` | The board activity factor (see [Scoring](#scoring)). |
| `heatWeights` | `{ vp: 0.35, vc: 0.25, climb: 0.15, acc: 0.15, points: 0.1 }` | Feature weights in the heat. They must sum to 1. |
| `heatLevels` | `{ h1: 60, h2: 80, h3: 92 }` | Heat thresholds of H1, H2 and H3, in ascending order. |
| `gates.burst` | `{ consecutiveSamples: 2, heat: 60, singleSampleHeat: 80, minPoints: 90, maxAgeHours: 24 }` | G1. |
| `gates.discussion` | `{ vcPercentile: 0.8, minComments: 90 }` | G2. |
| `gates.sustained` | `{ consecutiveSamples: 6, maxRank: 10, minPoints: 220, maxAgeHours: 24 }` | G3. |
| `reference` | `{ vpPerHour: 60, vcPerHour: 40, climbPerWindow: 10, accPerHour: 40, points: 300 }` | The rates each feature is normalized against. |
| `relevance` | `{ coreWeight: 1.25, unrelatedWeight: 0.6, maxBatch: 10, timeoutMs: 60000, blockUnrelated: true }` | The title screen and its effect on heat and gates. |
| `productReleases` | `{ minPoints: 40, minComments: 10, maxAgeHours: 12 }` | The first-party product-release scan and gate. The scan asks the search API for stories at these floors, capped at five days old. Set it to `false` to turn both off. |
| `refresh` | `{ minNewComments: 20, maxAgeHours: 24, intervalMinutes: 180 }` | When a published story is read again. |
| `push` | `{ minImportance: 2, borderlineImportance: 3, borderlineMinHeatLevel: "H1" }` | The `decide` thresholds. |
| `read` | `{ evidenceChars: 36000, maxComments: 16, commentRequests: 60, pageBytes: 1048576, pageTimeoutMs: 10000 }` | The evidence bounds for one reading. |
| `profile` | Readers: software and machine learning engineers who are passionate about AI and use it in their daily development. Topics: AI engineering, coding agents, model releases, developer tools. Products: Codex, Claude, GLM, Antigravity. | Who the readers are and what they follow. `readers` is a noun phrase that completes the title screen's opening sentence ("You pick stories for …"); both prompts include the lists. A deployment may set any of the three, for example `{ readers: "the engineers who read this site" }`. |

## Reading Hacker News

The source reads two APIs, both public and without a key, through `ctx.fetch`:

- **The official API** (`hacker-news.firebaseio.com`): the ranked list of the front page, and one request per story.
- **The search API** (`hn.algolia.com`): many stories in one request, each with its points, comments and `updated_at`, the time the search index last updated its numbers. Its numbers trail the official ones by a few minutes and a few points, and its front page is not in rank order, so the ranks always come from the official list.

| Request | Asks for | When |
| --- | --- | --- |
| 1. List | `topstories.json` | Every poll. If it fails, the poll fails. |
| 2. Front page | `search?tags=front_page` | Every poll. |
| 3. Followed | `search?tags=story,(story_<id>,…)` with the followed stories off the board, at most 100 | When any story is followed. |
| 4. Scan | `search_by_date?tags=story&numericFilters=points>=<minPoints>,num_comments>=<minComments>,created_at_i>=<now − maxAgeHours>` | When `productReleases` is on. |

Requests 2 to 4 run together and ask only for the fields the poll reads (`attributesToRetrieve`, no highlighting): about 8 KiB for the front page and 30 bytes a story more for the others. The `>=` filters are inclusive and `>` is exclusive, checked on `points`, `num_comments` and `created_at_i` against a story whose numbers no longer change. The scan returns at most 100 stories, newest first; a full page is logged as `hn.scan_truncated`.

**Fallback.** A board story missing from every search response, or whose `updated_at` is more than `bulk.maxStaleMinutes` old, is read from the official API. When the front-page request fails, times out or does not parse, the whole board is. The followed stories are not read when request 3 fails, and the scan does not run when request 4 fails; neither is read story by story. The poll still succeeds. At most `top` official story requests are made in a poll, `fetchConcurrency` at a time.

**Samples.** A story read from the search API is sampled at its `updated_at` (at most the poll's time); one read from the official API is sampled at the poll's time. The rank in a sample is the story's board rank at the poll, or null off the board. When the time a story's numbers are from is no later than its newest sample, nothing is appended: the search index has nothing new, or a fallback sample is already newer.

## Following

A story that has been on the board keeps being followed after it leaves it, through request 3, and so does a published story:

- **Age.** A story off the board is followed while it is at most `gates.burst.maxAgeHours` (24) old by the poll's clock. Past that, its tracking row is dropped before the poll asks for it. A published row is kept, and is no longer followed.
- **Limit.** Of the stories that may be followed, published ones come first, then the hottest by the heat of their newest sample, up to `followLimit`. A tracked story past the limit is dropped.
- **Scoring.** A followed story off the board is sampled with a null rank and scored as a story off the board always was: its velocities are measured over the window behind the sample, G1 and G2 can open, and G3 cannot, because its run needs ranked samples.

A story the scan found and that was never on the board is not followed: the scan finds it again each poll while it meets the scan's floors. When the scan runs and no longer returns it, its row is dropped.

## A poll

1. **List.** Read `topstories.json`. The first `top` ids are the board, ranked 1 to `top`.
2. **Rows.** List the `track` and `published` rows. Choose the followed stories (see [Following](#following)).
3. **Read.** Make requests 2 to 4 together, then the official fallback requests. If no board story could be read at all, the poll fails, just as when the list fails. A dead, deleted or missing story the official API reports is dropped from tracking.
4. **Scan.** A scan candidate that is neither on the board nor published nor followed is watched only if it has a link, is at most `maxAgeHours` old, and has at least `minPoints` points and `minComments` comments. It is skipped if another story already claimed its page's canonical address.
5. **Sample.** Append `[time, rank, points, comments]` to each story's row when its numbers are newer (see [Samples](#reading-hacker-news)), then compute the features of its newest sample and the board's activity factor.
6. **Screen.** Make one `fast` model call for the tracked stories with no verdict under the current title-screen prompt. See [The title screen](#the-title-screen).
7. **Score.** Score each tracked story read this poll (see [Scoring](#scoring)), whether or not it gained a sample, then apply the first rule that matches:
   - The story qualifies: it is proposed and its row moves to `published`.
   - Otherwise its row is written back when it gained a sample, a verdict, or a place on the board, or when it left the board or came back to it.

   Score each published story that gained a sample too, and raise its entry when it runs hotter (see [Raise](#raise)).
8. **Refresh.** Test every published story read this poll, except one raised this poll, against the refresh rule (see [Refresh](#refresh)).
9. **Finish.** Write the ranked board, and log one `hn.polled` line (see [Requests](#requests)).

### Deadline

The poll stops starting work at `ctx.deadline`, which is the end of the engine's poll claim. It checks before each wave of fallback reads, before each story it observes, before each row it writes, and before each refresh. The title screen's timeout leaves 30 seconds before the deadline for the writes that follow.

Each row is written alone, so whatever a cut-short poll wrote is consistent. A cut-short poll does not write the board, and the next poll reads everything again.

### Proposals

| Field | Value |
| --- | --- |
| `key` | The story id, as a string |
| `url` | The story's link, or its discussion page for a text post |
| `title`, `publishedAt` | As Hacker News gives them |
| `tags` | The relevance label (`core`, `adjacent` or `unrelated`); empty when unjudged |
| `facts` | `storyId`; `heat`, `level` and `gates` at the qualifying sample; `relevance`; `productRelease` (qualified through the product-release gate alone); `points`, `comments`, `qualifiedAt` |
| `origin` | "Hacker News", with the `icon` option |
| `figure` | None |

The facts only go up afterwards, through a [raise](#raise) or a [refresh](#refresh). Proposing a key that already has an entry changes nothing.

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

The window is at most `windowMinutes` long, but it always keeps at least three samples (or `gates.burst.consecutiveSamples`, if larger), so a story sampled sparsely still measures a velocity. A story's first sample has no velocity.

The heat runs from 0 to 100:

1. Divide each feature by its `reference` rate and clamp the result to 0..1.
2. Combine the results with `heatWeights` and multiply by 100.
3. Multiply by the relevance weight, then cap at 100.

The level is H1, H2 or H3 at `heatLevels`, and null below H1.

### Uneven samples

Samples from the search API are not one poll interval apart: they are as far apart as the index's updates, and the newest can be minutes older than the poll. The scoring was checked for this:

| What | Across uneven samples |
| --- | --- |
| `vp`, `vc` | Measured over the real time between the window's first sample and the newest one. |
| `acc` | The change in `vp` over the real time since the earliest measured velocity in the window. |
| `climb`, `points` | Unaffected. |
| The window | Anchored on the newest sample's own time, not the poll's. |
| `ageH` | The age at the newest sample. The age rule for following uses the poll's clock instead, so a story whose numbers stopped moving still ages out. |
| G1, G3 | Count samples in a row, not minutes. A skipped sample stretches a run in time, so a gate opens no earlier than with one sample a poll. G3's run stops at the first sample off the board. |
| Velocity floor, `sampleCap` | Count samples. A poll appends at most one sample a story, so the cap still covers three windows. |
| A story whose numbers stopped moving | No sample is appended, so its features stay those of its newest sample and are scored again each poll at the poll's activity, instead of decaying toward zero. |
| After a fallback | A fallback sample is stamped at the poll's time and the search data that follows is a few points behind the official numbers, so the next `vp` can be slightly low or negative for one window. The normalization clamps it at 0. |

`scoring.test.ts` checks one uneven series against hand-computed numbers.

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

A story seen only below the board (found by the scan and never on the board since) has no ordinary gates. It can qualify only as a product release. A story followed after leaving the board has the ordinary gates.

## The title screen

Each poll sends at most `relevance.maxBatch` unjudged tracked stories to the `fast` model, in poll order (board, followed, scan), as one call. When the board alone would fill the batch, the last slot goes to the first story seen only below the board. A poll with no unjudged story makes no call.

The call is bounded by `relevance.timeoutMs` and by the time left before the poll's deadline, minus 30 seconds.

- **Stored verdicts.** Each verdict is stored on the story's row with the prompt's hash: the engine's `promptHash` over the system text and the response schema. The story is asked again only when that hash changes. The system text includes the profile, so changing the topics or the products asks every tracked story again.
- **Failures.** Any failure of the call, the engine's `ai_paused` included, is logged and leaves the stories unjudged. Unjudged stories are tracked and asked again next poll, but they cannot qualify while the block is on. A model failure never fails the poll.
- **Published stories.** A published story keeps the verdict it qualified with.

The prompt is the predecessor's title screen as of its pull requests 91 to 93, including the `primary_product_release` nomination and the wording on frontier-lab statements and on security.

## Refresh

A published story is revised (`reason: "discussion_grew"`) when all of these hold at a poll that reads it, on the board or followed, whether or not its numbers moved:

- it is at most `refresh.maxAgeHours` old;
- its last reading is at least `refresh.intervalMinutes` old;
- it has at least `refresh.minNewComments` more comments than that reading saw;
- its entry is `listed`. An entry being read, waiting for a reading, or discarded is not revised.

When `revise` refuses because the entry is being read, the next poll tries again. The revised entry waits as `queued` until it is read, so it is never revised twice for the same growth. The revision carries the facts the story has earned (see [Raise](#raise)) when they are hotter than the entry's.

## Raise

A story's facts record how hot it ran when it qualified, and `decide` reads them: a story that qualified through the product-release gate alone needs an engagement gate or the product-release floor, a borderline score needs `push.borderlineMinHeatLevel`, and the tier is the level. A published story that runs hotter afterwards earns new facts, and its entry is revised with them (`reason: "heat_rose"`) and read again, so the reading is judged on them.

- **Earned facts.** Each poll that adds a sample to a published story at most `gates.burst.maxAgeHours` (24) old scores it as a tracked story is scored, with the verdict it qualified with. Every gate it opens joins the earned facts' gates, a higher level replaces their level and heat, and the sample's points and comments come along. Nothing in them ever goes down. `relevance` and `qualifiedAt` stay as they were, and `productRelease` turns false once any gate is open.
- **When it is revised.** The earned facts must open the first gate or reach a higher level than the entry's facts. When the newest reading recorded its rubric, `decide` over the earned facts with that rubric must also move the verdict up (`notify` over `timeline`, or a higher tier). Only an entry at rest on the site (`listed`) is revised: one being read or waiting is tried again at a later poll, and a discarded one never is.
- **Once.** A revision hands the earned facts to the entry, so the same heat never revises it again. Each story is revised at most once for its first gate and once for each higher level. The engine plans a delivery only on a route with none for the entry and never sends one twice, so a raise sends an entry at most once, and a raise after it was sent only changes its tier on the site.
- **Bounds.** Past 24 hours old, or once the poll stops reading the story (off the board and no longer followed, or its row expired), it is never scored for a raise again. A story whose row predates the raise reads its entry's facts once, when a sample first reaches a gate or a level; a reading that predates the rubric field counts as one that would move the verdict.
- **Cost.** A raise is a new `deep` reading, so the verdict also rests on that reading's rubric: a reading that scores the story lower leaves it where it stands, because the engine never demotes an entry.

## Reading

1. Read the story item. If it is gone, the outcome is `nothing` (`story_unavailable`) with no model call.
2. Gather the evidence:
   - **The piece.** This is the linked page or, for a text post, its body. The page is read by the engine's shared `readLinkedPage` with `read.pageTimeoutMs` and `read.pageBytes` (see [Linked pages](../../docs/contracts.md#linked-pages)): HTML, XHTML, plain text, Markdown and complete PDFs up to 5 MiB when a converter is available, a challenge, CAPTCHA, sign-in or paywall wall and every status outside 2xx stop it, and an application shell yields only the article or main landmark of its `noscript` block. The text is cut to three quarters of `read.evidenceChars`. Verified GitHub PDF viewers supply the raw file’s text while keeping the viewer link. A page that cannot be read leaves a text post's own body, or else the discussion; a wall never leaves anything of its own.
   - **The comments.** The comment tree takes at most `read.commentRequests` item requests, 30 replies to the story, two levels below them, and 800 characters a comment. The reading sends at most `read.maxComments` comments in display order, each at most 1,500 characters, within the remaining budget. On a refresh, the comments the previous reading did not see come first.
   - **The prior reading.** On a refresh, this is the previous reading's summary, points and discussion summary. The prompt treats the prior points as the selection already made from the same piece: a refresh corrects a point that misreads the piece, drops one the piece does not support, and adds one only for something none of them covers that matters more than the least important of them, so the list does not grow with each refresh. The refresh instruction alone decides what a refresh keeps and adds: every prior point the piece still supports is kept as it is, because the point count limits what a reading adds and never removes a supported prior point; a required step no prior point states is always added in its own point when the piece now supports it or a newer comment from the piece's author or a self-identified maintainer states it, the one case where a comment feeds a point on a refresh, and when the points already number `POINTS_BUDGET` it replaces the least important ordinary prior point. Otherwise comments stay out of the points, except a step readers must take that a comment from the piece's author or the project's maintainer states, which gets its own point on top of the count, with a piece or without one.
   - **How it ran on Hacker News.** The heat level, points and comments in the entry's facts, as `hackerNews`. The prompt asks for scores on the content and lets heat break one tie: a grounded essay on how AI changes engineering work or organizations, with implications beyond its own team, that falls between `impact` 1 and 2 is 2 at H2 or H3. Heat never moves `fit`. A story that runs hotter after its reading is read again only when the earned facts move the verdict under the stored rubric (see [Raise](#raise)), so heat alone does not prompt that tie to be broken again. The rank is not in the facts, so the reading does not see it.
3. If there is neither a piece nor a comment, the outcome is `nothing` (`no_evidence`) with no model call.
4. Make one `deep` call. The model writes the headline (null when the title is already in the locale's language), the summary, the points with optional implications, the discussion, and the editorial rubric (`fit`, `impact`, `substance`, `evidence`, each 0 to 3). The job is the shared `BRIEF` from `@tracker/editorial`: what changed, was found or is new, and what it means for an engineer who uses AI coding tools every day, leaving out background, the author's or vendor's framing, implementation detail that changes nothing the reader does, and all but the one or two items of an optional or exhaustive list that matter, while every step or flag the reader must take is kept. Importance sets the count, as a cap the prompt states and the program does not enforce: two or three points for a minor piece or a narrow finding, three or four for a typical one, and five or six, never more, only for a major release or a study with several significant findings. A step the piece says readers must take to stay safe or keep something working (not advice, a principle or a recommended practice, which counts like any other point), such as rotating a key or upgrading past a flawed version, is always its own point, opening with the step, and does not count toward that number; a required step never goes in a second sentence, which cleaning drops first when a point runs long. The points hold the claims, findings and numbers a reader most needs, one point each, with the details and numbers of one finding or change, several changes to one feature, or several results of one measurement kept in one point. A point is kept only when leaving it out would cost the reader something they need to know, so background, asides, illustrative examples, minor details and a long piece's lesser benchmarks are left out. Each point is one short sentence holding one fact, never two joined by a semicolon, with a second sentence only for a caveat or warning it rests on, or to say in a few words what an unfamiliar tool or term is. No point restates the summary, but the details behind its news belong in the points. Importance decides what is kept and which point opens, not the order of the rest: the points open with the most consequential thing the summary leaves out, keep points on one subject together with the main one first, and end with the least important kept point. A reply on the page that only agrees, objects or jokes, with no fact, number or first-hand account, is not a point, and neither is a quote whose content the page does not show. The summary is one sentence, with a second only for a fact the reader needs, such as that the page could not be read in full, and its first sentence stands alone in lists, so it leads with the piece's most consequential claim or result and something the headline does not say, attributing an argument to its author. What the piece only asserts, as against what it shows, is reported as its claim. Every prose field is written in the deployment's language, named by `outputLanguage` from `@tracker/editorial`, even when the piece is in another language. A refresh is written for a reader who never saw the earlier reading, with no word that compares with it. The document keeps every point the model gives. The schema refuses more than `POINTS_BUDGET` (24) points, a technical budget against a runaway answer, not an editorial count; a card that a platform cannot carry is shortened by the output, not here. The schema caps every length. The prompt asks each prose field for a length from `BRIEF_LENGTHS` in `@tracker/editorial` and names its character limit (`PROSE_LIMITS` in `src/prompt.ts`) beside it with `hardLimit`, so the model writes within what cleaning keeps instead of losing a required step to the cut; the schema allows twice those limits, because a provider that decodes against the schema closes a string at its `maxLength` mid-word. Lengths are counted in code points, as zod counts them. Cleaning then holds the field to its length by dropping whole trailing sentences, a last-resort guard the prompt's condensing rules are meant never to reach, never splitting a code span, so a field that runs long never ends mid-clause. When even the first sentence is too long, a complete one is kept whole, and a fragment with no end of its own (one a length bound cut off) is cut at its last space or clause mark and ends with `…`.
5. Record what the reading saw in state, for the refresh rule and the next reading.
6. If the rubric is not publishable, the outcome is `nothing` (`rubric_not_publishable`). Otherwise the program builds the document.

### The document

- **Headline.** The model's translated headline, or the entry's title.
- **Summary.**
- **`points` block.** One point per item, with its implication as the note. The implication is the AI's own inference from its point, under the definition submissions shares (`insightInstructions` from `@tracker/editorial`): what the piece states and what the Hacker News comments concluded are not insights. The point with the piece's main news usually has one, and a measured result or a change in how engineers work does when it has a consequence the reader would not draw from the point alone; a reading keeps at most two, a minor piece may have none, and background and minor points rarely have one. The points report the linked piece, including the replies on the page itself, such as a maintainer's answer on an issue; what the Hacker News comments said appears only in the `discussion` block, with one exception on every reading: a step readers must take that a comment from the piece's author or the project's maintainer states gets a point of its own on top of the count, with a piece or without one. When there is no piece, the points come from the claims, findings and numbers in the comments, one each, and the summary says that the linked page could not be read. The prompt puts no separate limit on how much these points weigh in the rubric: with no piece, the scores rest on the comments.
- **`discussion` block.** The discussion summary, one or two sentences, and stances: the prompt asks for up to three, usually two, that tell the reader something the piece does not (first-hand experience, a correction, a substantive objection), and none that repeats a point drawn from the comments when the page could not be read; the document keeps up to four. The model chooses each stance's side (`for`, `against`, `context`), and its label comes from `src/labels.ts`, a table over every locale.
- **Links.** `links.source` is the story's link, and `links.discussion` is its Hacker News thread.

**Cleaning.** All model text goes through the kernel's `cleanModelText`. A stance or point that cleans to nothing is dropped. A summary or every point cleaning to nothing is a model slip: the reading fails with the retryable `invalid_response`.

**Hashes.** The `inputHash` is the SHA-256 of the user prompt, which holds all of the evidence. The user prompt is also pinned as a blob, and that blob is the `evidenceRef`. Golden tests pin both prompt hashes.

**The original.** `original` reads that blob back for a digest: the piece's title and text (the title of the story when there is no piece) and the comments read with it. The earlier reading a refresh carries is left out, so a digest never reads a summary as the source.

Model errors, including `ai_paused`, pass through, and the engine puts the reading back. A retryable failure reading the story or its comments fails the reading so that it is retried. A permanent failure on one comment skips that comment.

## Deciding

`decide` is pure. It derives the importance from the rubric and never asks the model for it:

| Rubric | Importance |
| --- | --- |
| Any dimension is 0, or `fit` is 1 (little bearing on the readers' work) | 1 |
| Otherwise | `impact + substance − 1` |
| `fit` 3 and `evidence` 3 (a first-hand development in focus) | One higher, at most 5 |
| `evidence` 1 | At most 3 |

The rule, `hn.story`, picks the first outcome that applies:

| Outcome | When | Reasons |
| --- | --- | --- |
| `discard` | The rubric is not publishable: `fit`, `impact` or `substance` is 0, or `substance` 1 with `evidence` 0. `read` already returns `nothing` for these, so this only matters when stored inputs are judged again. | `rubric.not_publishable` |
| `discard` | `fit` is 1: little bearing on the readers' work, such as news specific to a language outside their stack. | `rubric.low_fit` |
| `discard` | `fit` is below 3 and `impact` is 1: outside the readers' focus with little to act on, such as one project's own response to a wider change, a minor update or a curiosity, whatever its importance. | `rubric.low_impact` |
| `timeline` | The story qualified through the product-release gate alone and its rubric is below `fit` 3 with at least 2 in each of `impact`, `substance` and `evidence`. | `product_release.below_floor` |
| `notify` | The importance is at least `push.minImportance`. | `push.importance` |
| `notify` | The importance is at least `push.borderlineImportance` and the heat level at qualification is at least `push.borderlineMinHeatLevel`. | `push.borderline` |
| `timeline` | Otherwise. | `push.below_floor` |

- **Tier.** H3 gives tier 3, H2 tier 2, and anything else tier 1.
- **Reasons.** Every verdict except `rubric.not_publishable` also carries `importance.<n>` and `heat.<level>`, so a discarded near miss (`rubric.low_impact`, often importance 3) reads apart from a story outside the readers' stack (`rubric.low_fit`, importance 1).
- **Rule version.** The rule's `ruleVersion` covers the three `push` thresholds. Its revision is 2 since `fit` 1 derives importance 1 and the two discard rules were added.

The anchors in the prompt carry the editorial tuning: what the derivation cannot tell apart is scored apart by the model. A physical-access hardware exploit scores `fit` 1 and `impact` 0, so it is not publishable at all. An update to a language outside the readers' languages scores `fit` 1, and one project's or protocol's own response to a wider change scores `impact` 1 with the `fit` of its subject, and so does advice for a system that operators rather than these developers run, even when it applies today; outside the focus, both are discarded. The wider change itself, such as an industry-wide advisory, scores `fit` 2 and `impact` 2 or 3 and is sent, and a project's response that is itself about how AI changes engineering work stays `fit` 3 and is judged by the ordinary floor, as does a tool or language built for AI-written code. The web platform, common file and image formats and front-end tooling are inside the readers' stack. `decide.test.ts` pins six such stories with the scores the anchors are written to give them.

## Presentation

What the reader site shows for a story, without knowing it came from Hacker News:

- **Origin and figure:** "Hacker News" with the `icon` option, and no figure.
- **Pulse:** the entry's attention line, from the story's display history (see [State](#state)). A poll sets it for every published story whose history it extended, the stories it proposed included, after the board is written. Up to 48 heats are picked evenly from oldest to newest, always keeping the newest, and `at` is the newest point's time. A poll that added no point leaves the pulse as it was, and the deadline stops these writes like any other. The poll log line counts them as `pulsed`. The source's `pulseThreshold` is the floor of heat level H1 (`heatLevels.h1`, 60 by default), so the timeline draws each pulse on the same 0 to 100 scale as the trend page, ruled where the story enters or drops below H1. It marks a heat level only: crossing it neither notifies a story nor puts it on the board, which take the rule's other conditions.
- **Filter label** (`title`): コミュニティ, 社区, Community.
- **Why it was selected** (`explain`): one row for each kind of reason the rule recorded, from `src/labels.ts`. A reason this rule does not know is left out. The rubric's importance is not labelled as importance (重要度), because the site's tier row already uses that word.

| Row | ja | zh-CN | en |
| --- | --- | --- | --- |
| Importance label | 内容の評価 | 内容评分 | Editorial score |
| `importance.<n>` | `{importance} / 5` | `{importance} / 5` | `{importance} / 5` |
| Heat label | 勢い | 热度 | Heat |
| `heat.h3` | 非常に強い | 极高 | Very high |
| `heat.h2` | 強い | 很高 | High |
| `heat.h1` | あり | 正在升温 | Rising |
| `heat.none` | 目立った勢いはない | 未达到热度门槛 | Below the heat levels |
| Decision label | 判断 | 判定 | Decision |
| `push.importance` | 内容の評価が通知の基準に達した | 内容评分达到推送标准 | Its editorial score reached the bar for a notification |
| `push.borderline` | 評価は基準すれすれだが、勢いがあるため通知 | 评分处在临界线上，凭热度获得推送 | A borderline score, carried over the bar by its heat |
| `push.below_floor` | 通知の基準には届かず、タイムラインにのみ掲載 | 未达到推送标准，只收录到时间线 | Below the bar for a notification, so on the timeline only |
| `product_release.below_floor` | 製品リリースとして拾ったが、その基準には届かず、タイムラインにのみ掲載 | 作为产品发布收录，但未达到相应标准，只收录到时间线 | Found as a product release but below the bar for one, so on the timeline only |
| `rubric.not_publishable` | 掲載するほどの内容はないと判断 | 判定为没有值得收录的内容 | Nothing in it worth publishing |
| `rubric.low_fit` | 読者の関心領域から遠いため、掲載を見送り | 与读者关注的领域相距较远，不予收录 | Too far from what the readers follow to publish |
| `rubric.low_impact` | 読者の関心には沿うが、実務への影響が小さいため、掲載を見送り | 与读者关注的领域相关，但对实际工作影响有限，不予收录 | Relevant to the readers, but too little to act on to publish |

The editorial score row also carries `meter: { value: importance, max: 5 }`, which the entry page draws as five segments; the value above stays its text.

## Tuning

| To change | Edit | Effect |
| --- | --- | --- |
| What gets read | `gates.*` floors, `heatLevels`, `relevance.coreWeight` / `unrelatedWeight`, `productReleases` | New qualifications, and the raises of published stories from the next poll. Facts already on an entry are not lowered. |
| What gets sent | `push.*` | The rule version changes. Stored verdicts are judged again only by the engine's explicit re-judge command. |
| How often a story is re-read | `refresh.*` | Takes effect on the next poll. |
| Cost of a reading | `read.*` | Changes the input hash, so the next reading of an entry is a new one. |
| Who the readers are | `profile` (`readers`, `topics`, `products`) | Changes both prompt hashes: every tracked story is screened again, and the golden tests must be updated. |
| The readers' languages and plans | `READER_PROFILE` in `@tracker/editorial` | Changes the reading's prompt hash only: the title screen does not include it, so what gets read does not move. |

A change to either prompt's text or schema shows up as a deliberate diff in the golden hashes in `src/read.test.ts`.

The rubric lives in `@tracker/editorial`, so every source that judges by it shares one text: the anchor text, the score schema, the readers' profile, and the derivation of relevance and importance above. The product-release floor and the lead line that points the rubric at the linked piece stay in this package.

## State

All rows live in `ctx.state`. The engine namespaces them by source. Every value is parsed with a schema when it is read. The `track` and `published` rows also expire `sampleRetentionHours` after their last write, as a backstop to the rules below.

| Partition | Key | Value | Written by | Bound |
| --- | --- | --- | --- | --- |
| `track` | Story id, zero-padded to 12 digits, so key order is id order | Title, link, publish time, samples, verdict (label, nomination, prompt hash), the display history, `leftAt`, `belowBoard` | Poll, with `ifVersion`, when the story gains a sample, a verdict or a place on the board, or `leftAt` changes | The board (`top`), at most `followLimit` followed stories, and the scan's candidates (at most 100). A story off the board past `gates.burst.maxAgeHours` (24 h), at least five days old, past the follow limit, or no longer returned by the scan is dropped, and a dead or deleted story at once. |
| `published` | Story id, padded | As `track`, plus `proposedAt`, the entry's `facts` as the poll last handed them, and the `earned` facts (see [Raise](#raise)); both null on rows stored before them | Poll, with `ifVersion`, when the story gains a sample, `leftAt` changes, or its facts or earned facts change | Stories proposed or sampled in the last `sampleRetentionHours` |
| `reading` | `<padded id>:<6-digit revision>` | Revision, time, comment count seen, comment ids sent, summary, point texts, discussion summary, the rubric (null on rows stored before it) | Read | One per reading. Expires an hour after the refresh age (25 h after the story was posted). |
| `url` | SHA-256 of the canonical page address | The story that first claimed it | Poll, create-only (`ifVersion: 0`) | One per story with a link. Expires `sampleRetentionHours` after the story was posted. |
| `meta` | `board` | The latest completed poll's ranked list: id, rank, title, links, points, comments, heat, level, the heats of the display history, relevance, published. Then `left`: the most recently proposed published stories off the board, with the same fields, `proposedAt` and `leftAt` | Poll, only when the poll completes | One row, at most `top` entries in each list |

**Samples.** A sample is stored as the tuple `[at, rank, points, comments]`. A story keeps at most `3 × max(ceil(windowMinutes / pollEveryMinutes), velocity floor) + max(gate sample counts) + 1` samples: 25 with the defaults. That is everything the score of its newest sample and the one before it reads, with one to spare, so dropping older samples changes no score. Samples older than `sampleRetentionHours` are dropped too.

**Left time.** `leftAt` on a `track` or `published` row is the poll's time when the story was first read off the board after a sample on it. It stays while the story is off the board, is cleared when it is back, and carries over when a story followed off the board is proposed. A story never seen on the board has none. Rows stored before the field read it as null.

**Display history.** Each `track` and `published` row carries `line`, the story's heat over time for readers, separate from the samples: tuples `[at, heat, points]`, where `at` is the sample's time and `heat` is the board heat at that sample, rounded to one decimal. A new sample adds a point; a point in the same 15-minute slot as the newest one replaces it, and points more than 48 hours older than the newest are dropped, so a line holds at most 192 points (about 5 KiB of JSON). A story is followed for at most a day, so a line holds about 96 points in practice. The newest point's heat also ranks the stories for the follow limit. Scoring never reads it. The board copies the heats from the 24 hours ending at each story's latest sample for the trend page.

**Steady state.** In a 72-hour simulation with the default configuration, 12 or 24 new stories reached the board every hour (24 is more churn than the real front page), and every story stayed readable. The values below are the JSON sizes of the stored values:

| Partition | Rows | Size |
| --- | --- | --- |
| `track` | ~150: the board, 100 followed, the scan's candidates | ~155 to 250 KiB (1 to 1.6 KiB each, a third of it the display history) |
| `published` | One per story proposed in the last 72 hours | ~3 KiB each |
| `url` | One per story seen in the last 72 hours: ~860 at 12 an hour, ~1,730 at 24 | ~20 B each, plus the 64-character key |
| `meta` | 1 | ~25 KiB, most of it the board's lines |

The `track` partition is bounded by the configuration, not by traffic: at most `top + followLimit + 100` rows. Reading rows add about 1 to 2 KiB per reading of a story under 25 hours old.

**The trend page** reads `meta/board` only (see [The trend page](#the-trend-page)).

## The trend page

The source mounts one page, `/s/hn/trend` (`src/pages/trend.ts`), listed in the site navigation. It answers one question: what is on the front page right now, how hot each story is, and what the tracker did with it.

- **Rows.** One per ranked story of the latest completed poll's board (`meta/board`), in rank order: rank, the title with its points (a flame) and comments (a speech bubble), the heat score and level with the heat line, and the relevance label. The icons are decorative; each number keeps the locale's word for assistive technology.
- **Where to read.** A story opens in place (a `<details>` around the title and numbers, opened from its summary, or from anywhere on the row while the page's script runs) to show only the ways to read it that exist: the summary and analysis on this site when the timeline lists it, the original when the story links out, and its discussion. Opening another story in either table closes the one already open.
- **Heat line.** A sparkline of the story's display history beside its heat (`sparkline` from `@tracker/ui`): inline SVG with no script, on a fixed 0 to 100 scale so rows compare, with a dot on the latest point. A faint dashed rule marks the floor of heat level H1 (`heatLevels.h1`), the same rule as on the timeline, so a story's line compares across pages; it marks a heat level, not a gate. The line and its dot keep their gold on and above the rule and turn grey below it, changing colour where the line crosses. A story that left the board takes the plain gold above the rule, never the strong one, and keeps its muted heat. Its text alternative states the trend in words with the first and latest heat: rising, steady (a change of at most 5), or falling; one point and no point have their own sentences.
- **Left the front page.** Below the board, the published stories that have left it and are on the timeline, from the board's `left` list, most recently proposed first. Stories published at least five days ago are omitted (the proposal time is used only when an entry has no publish time): when it left the board (in the rank column, as 「{time} に圏外」, 「{time} 跌出首页」 or "Left {time}", with the locale's date and time; nothing when it is not known), the title, points and comments with the same ways to read it, heat with its line, and the timeline state. The section is left out when there is none.
- **Three statuses, kept apart.**

  | Column | Shows | From |
  | --- | --- | --- |
  | Qualified | Qualified, or not yet | The board's `published` flag |
  | Timeline | On the timeline, being read, read and not listed, reading failed, or not listed. A state only: the way to the entry page is in the opened story. | The entry: `listedAt` first, then its status |
  | Notification | Per delivery row: planned, sending, dry run (not posted), posted, accepted (not confirmed as posted), outcome unknown, failed with its error code, expired unsent, or skipped with the reason. Not planned when there is no row. | The delivery rows. A `sent` row is "posted" only with a provider message id; a dry-run row never is. Rows are named by output when there are several. |

- **Stale.** When the board is older than two poll intervals (`2 × pollEveryMinutes`), a notice says so with the board's time.
- **Empty.** Before the first completed poll, the page says that the board appears after the first one.
- **Reads.** One `get` of the board, then the entry of each qualified story, the deliveries of each entry whose outcome is `notify`, and the entry of each story that left the board, ten at a time: at most `1 + 3 × top` store reads. The page reads no samples.
- **Text.** Every word comes from `TREND_LABELS` in `src/labels.ts`, a table over every locale. A skip reason the table does not know is shown as its code.
- **Layout.** A table on wide screens, one card per story below 48rem (it fits 360 px). The site caches it like its other pages (60 seconds).

## Requests

**One poll** makes, with the defaults:

| | Hacker News requests | State operations |
| --- | --- | --- |
| Normal | 4: the list, the front page, the followed stories, the scan | 2 lists, a put for each story whose numbers moved (up to about 30 + 100 + the scan's candidates), a get and a put for each new story's address, a list for each published story read (the refresh rule), and the board's put: about 50 to 250 |
| Front page down | 4 + `top` | As above |
| `bulk: false` | 1 + `top` | As above, without followed stories |

Each request through the platform's guarded fetch may cost more subrequests than one (the Cloudflare platform resolves the host first). The poll also makes at most one model call.

**One reading** makes 1 story request, at most 1 page request, and at most `read.commentRequests` (60) comment requests, plus one model call.

**The poll log line.** Each completed or cut-short poll logs one `hn.polled` line with:

| Field | Meaning |
| --- | --- |
| `board`, `proposed`, `revised`, `dropped`, `cutShort` | The poll's summary |
| `activity`, `observed` | The activity factor, and how many stories were scored |
| `bulkHits` | Stories whose numbers came from the search API |
| `followed`, `followedRead` | Stories followed off the board, and how many of them request 3 returned |
| `fallbackRequests` | Official story requests made: at most `top` |
| `oldestBulkAgeSeconds` | Seconds since the oldest search data used was updated, or null when none was used. It covers the followed stories, whose data is as old as their last change, so hours are normal. |
| `oldestBoardAgeSeconds` | The same over the board's stories read from the search API: how far the index trails the front page. Below `bulk.maxStaleMinutes` by construction, since staler stories fall back. |
| `requests` | Every request the poll made through `ctx.fetch`: the four above plus the fallback |
| `stateOperations` | Every `get`, `put`, `delete` and `list` on the source's state |
| `entryOperations` | Every `propose`, `revise` and `get` on the engine's entries |

A failed search request also logs `hn.bulk_failed` with the request (`front_page`, `by_id` or `scan`) and its error code.

**The linked page line.** A reading of a story with a link logs one `linked_page.read` line before the model call (see [Linked pages](../../docs/contracts.md#linked-pages)). The reader fetches comments before attempting the link. An oversized text page can supply an excerpt from the start. The log records `truncated: true` even if the prefix yielded no piece, and excerpt evidence carries the same flag. Its `fallback` is `none` when the page is the piece, `post_text` when a text post's body is, `discussion` when only comments remain, and `nothing` when the reading has no evidence.

On a platform that caps subrequests per invocation, `bulk: false` costs the most requests; lower `top` and `read.commentRequests` to fit.

## Fixtures

- **`fixtures/series.json`.** A recorded sample series: 22 stories over 24 polls five minutes apart, as a board would rank them. It holds a burst, a discussion that outruns its points, a story sustained near the top, an unrelated and an unjudged hot story, a sparse off-board story, and one older than a day. It also holds the predecessor's features, heat, level and gates for every sample, computed by the predecessor's own scoring code (pull request 93 head, `bce6527`, of the deleted predecessor repository) with its defaults.
  - `scoring.test.ts` replays the series through this package's scoring, from capped samples, and requires the same numbers with the predecessor’s 225-point sustained floor.
  - `poll.test.ts` runs it through real polls and requires the same proposals and board heats.
- **`fixtures/api/`.** Hacker News API answers in the shapes recorded from the live API on 2026-12-01 (story, text post, job, dead and deleted story, comment, dead and deleted comment, top stories), with the text replaced.
- **`fixtures/algolia/`.** The three search API answers exactly as the poll requests them, recorded together with the official list (`topstories.json`) on 2026-12-01 at 11:42:14 UTC, with titles and links replaced and every id, number and time kept. The front page held 30 stories, 29 of the official top 30 (board rank 29 was missing, and was in the scan's answer); the by-id answer returned all 25 stories asked for (positions 31 to 55); the scan returned 14 stories at 40 points and 10 comments in the last 12 hours, 4 of them below the board. `poll.test.ts` runs a poll on them.

The tests also carry the predecessor's checks:
- **`editorial-check`:**
  - the gate floors before and after the threshold change;
  - the derivation's boundaries;
  - the PR 91 product-release cases;
  - the PR 92 frontier-lab and security contrasts;
  - the product-release scan scenario, with a rank-149 launch qualifying at 52 points and 28 comments.
- **`hn-tracking-check`:** the failed poll, and dead, deleted and unreadable stories. The rotation it also checked is gone: stories off the board are followed through the search API instead.
- **`hn-refresh-check`:** the comment threshold, the age limit, and the interval.
- **`hn-deep-check`:** the outcomes of six stories.

## Offline

`src/offline.ts` holds this source's stand-ins for end-to-end tests and local runs without a network: `offlineScreen(role, prompt)`, `offlineStory(prompt, locale)` and `offlineHackerNews(clock, start)` (the official and search APIs, story pages and comments over a front page a test can change). A model answer is written in the given locale, says it is an offline reading, and fits this source's response schema (its test checks every locale); a prompt that is not this source's gets `null`. A deployment combines them into one model with `answeringLlm` from `@tracker/engine/testing`.
