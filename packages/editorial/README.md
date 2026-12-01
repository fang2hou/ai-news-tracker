# @tracker/editorial

The editorial rubric that more than one source judges a piece by, kept in one place so every source weighs it the same way and one edit reaches all of them.

| Export | What it is |
| --- | --- |
| `RUBRIC_INSTRUCTIONS` | The anchor text for the four dimensions, included in a source's system prompt |
| `rubricSchema`, `RUBRIC_DIMENSIONS` | `fit`, `impact`, `substance` and `evidence`, each a whole score from 0 to 3 |
| `profileSchema`, `profileLines` | What the readers follow (topics and products) and its two prompt lines; the rubric's top `fit` is this focus |
| `rubricRelevance` | `fit` 0 is `unrelated`, 3 is `core`, anything else `adjacent` |
| `rubricImportance` | The 1 to 5 importance, below |
| `rubricPublishable` | Whether the piece belongs on the site at all |

The model only scores. The program derives the rest:

| Rubric | Importance |
| --- | --- |
| Any dimension is 0 | 1 |
| Otherwise | `impact + substance − 1` |
| `fit` 3 and `evidence` 3 | One higher, at most 5 |
| `evidence` 1 | At most 3 |
| `fit` 1 | At most 2 |

A piece is not publishable when `fit`, `impact` or `substance` is 0, or when `substance` is 1 and `evidence` 0.

The text is a prompt's input, so editing it, or the profile, changes the prompt hash of every source that includes it. Each such source pins its hash in a golden test, and the diff shows there.
