# @tracker/editorial

The editorial rubric that more than one source judges a piece by, kept in one place so every source weighs it the same way and one edit reaches all of them.

| Export | What it is |
| --- | --- |
| `RUBRIC_INSTRUCTIONS` | The anchor text for the four dimensions, included in a source's system prompt |
| `rubricSchema`, `RUBRIC_DIMENSIONS` | `fit`, `impact`, `substance` and `evidence`, each a whole score from 0 to 3 |
| `profileSchema`, `profileLines` | What the readers follow (topics and products) and its two prompt lines; the rubric's top `fit` is this focus |
| `READER_PROFILE` | Who the readers are, as fixed prompt lines: the languages they write (TypeScript and Python first, then Go, Rust and Java) and that their organization works under enterprise plans of AI coding tools. The `fit` anchors name "the readers' languages", so every prompt that scores the rubric includes these lines; a prompt that summarizes for the same readers may include them too |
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

So `fit` 1 is the score for a piece that may be worth listing but not an alert: `fit` 1 alone does not make a piece unpublishable, and its importance of 1 is below every alert floor above 1 however hot it runs (the HN default floor is 2 and the submissions default is 3; a deployment that sets a floor of 1 still sends it). On Hacker News such a story is listed on the timeline when it passes the other publishability checks (a story that qualified only as a product release needs `fit` 3 to be sent in any case); a submission keeps its own gate, which declines it at the default floor. The anchors give it to news specific to a language or ecosystem outside the readers' languages (unless the piece itself shows consequences across the industry, a severe flaw in a widely deployed language or runtime, or consequences for tools, dependencies or infrastructure the readers use), to one project's or one protocol's own response to a wider change that the readers will not act on soon, and to pieces that touch technology only in passing.

The text is a prompt's input, so editing it, the profile or the reader profile, changes the prompt hash of every source that includes it. Each such source pins its hash in a golden test, and the diff shows there.
