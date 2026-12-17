# @tracker/editorial

The editorial rubric that more than one source judges a piece by, and the brief, the definition of an insight and the plain-prose rules that more than one source writes by, kept in one place so every source weighs a piece and labels an insight the same way and one edit reaches all of them.

| Export | What it is |
| --- | --- |
| `RUBRIC_INSTRUCTIONS` | The anchor text for the four dimensions, included in a source's system prompt |
| `rubricSchema`, `RUBRIC_DIMENSIONS` | `fit`, `impact`, `substance` and `evidence`, each a whole score from 0 to 3 |
| `profileSchema`, `profileLines` | Who the readers are (`readers`, a noun phrase that completes the sentence opening a source's prompt, by default software and machine learning engineers who are passionate about AI) and what they follow (topics and products), with the two prompt lines for the lists; the rubric's top `fit` is this focus |
| `READER_PROFILE` | The readers' stack, as fixed prompt lines: the languages they write (TypeScript and Python first, then Go, Rust and Java, besides SQL, shell and CSS that every such engineer uses), what those languages run on and handle every day (the web platform and browsers, common file, image and data formats, front-end and build tooling), and that their organization works under enterprise plans of AI coding tools. The `fit` anchors name "the readers' languages", so every prompt that scores the rubric includes these lines; a prompt that summarizes for the same readers may include them too |
| `BRIEF` | What a reading is for, as prompt lines included by the changelog, Hacker News and submissions prompts: brief a busy engineer on what changed and what it means for them, and leave out the rest. It names what to cut (background and history, the author's or vendor's motivation and marketing framing, a restatement of the headline, implementation details that change nothing a reader does, hedges, transitions, and all but the two or three items of a list that matter) and lets importance, not the source's length, set the length |
| `BRIEF_LENGTHS` | The length the prompts ask of a summary, a point and an insight, in English words and in Chinese or Japanese characters. They sit below what a reader should see, because models wrote about a fifth over the length they were given; a source's character limits (`PROSE_LIMITS`) stay a guard the prompt never names |
| `insightInstructions` | What a point's `implication` is, as prompt text, for Hacker News and submissions: the AI's own inference from the point, printed under it with a label saying so, holding a consequence an engineer would not draw from a first read of the point: a change to how they work or what they choose, a trade-off, a compatibility or migration risk, a cost, an unstated limit, or what it means beyond the piece. The point with the piece's main news usually gets one, and a measured result or a change in how engineers work does when it has such a consequence; most readings have one or two and a minor piece may have none, a reading keeps at most two on no more than half of its points, and a point that only describes, or whose consequence the reader would draw from the point alone, has null. The plain-prose rules govern its wording, not whether it is written. Anything the source itself states, a consequence, caveat, warning or required step included, is fact and goes in the point's text. A restatement, the point turned around into what the reader no longer has to do, a remark on what the source leaves out, a note of who is affected, advice the point already implies or only to watch, check or re-test, and lines true of any piece on the subject are worse than null. The insight states its consequence directly, with no meta-framing opener such as "This means" and no label of its own, because the card and the page print one |
| `PLAIN_PROSE` | The register every reading is written in, as language-agnostic prompt lines included by the changelog, Hacker News and submissions prompts: an editor briefing a fellow engineer in plain, neutral words with no emoji, no stock openers or closers, hype or vague praise the source does not back, set sentence patterns such as "not only ... but also" or dash chains, or hedging the source does not call for. Each locale pack's writing rules add the stock phrases specific to its language |
| `rubricRelevance` | `fit` 0 is `unrelated`, 3 is `core`, anything else `adjacent` |
| `rubricImportance` | The 1 to 5 importance, below |
| `rubricPublishable` | Whether the piece belongs on the site at all |

The model only scores. The program derives the rest:

| Rubric | Importance |
| --- | --- |
| Any dimension is 0, or `fit` is 1 | 1 |
| Otherwise | `impact + substance − 1` |
| `fit` 3 and `evidence` 3 | One higher, at most 5 |
| `evidence` 1 | At most 3 |

A piece is not publishable when `fit`, `impact` or `substance` is 0, or when `substance` is 1 and `evidence` 0.

So `fit` 1 is the score for a piece with little bearing on the readers' work: it does not make a piece unpublishable on its own, but its importance of 1 is below every alert floor above 1 however hot it runs (the HN default floor is 2 and the submissions default is 3). The anchors give it to pieces that touch technology only in passing and to news specific to a language or ecosystem outside the readers' languages, unless that news reaches beyond the language's users by one of three routes the `fit` 1 anchor names: consequences shown across the industry, a severe flaw in a widely deployed language or runtime, or consequences for tools, dependencies or infrastructure the readers use. One project's or protocol's own response to a wider change is not a `fit` question: its `fit` follows its subject, and the anchors give it `impact` 1 when the readers will not act on it soon. What each source does with these scores is its own rule: Hacker News discards `fit` 1, and `fit` below 3 with `impact` 1, so neither is listed; a submission keeps its own gate.

The text is a prompt's input, so editing it, the brief, the insight definition, the plain-prose rules, the profile (including `readers`) or the reader profile, changes the prompt hash of every source that includes it. Each such source pins its hash in a golden test, and the diff shows there.
