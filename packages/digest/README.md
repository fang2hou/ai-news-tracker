# @tracker/digest

The digests' writers: what each asks the model, and how its answer becomes an issue. The engine owns the schedule, the issue record, leases, retries, publishing and the send ([design](../../docs/design.md#digests)); this package owns the prompts and the shape of the answer.

```ts
daily({ to: "news", closesAt: "07:30", publishAfterMinutes: 30, staleAfterHours: 4 }); // a Digest
daily({ ..., llm: models(DIGEST_MODELS), profile: { products: ["Codex", "Claude"] } }); // its own model client and readers
```

## The daily brief

`daily(options)` is the digest `daily`, titled 日报 / 日報 / Daily brief. Its window closes every day at `closesAt` in the deployment's time zone; it is written then, published `publishAfterMinutes` later, and sent to the output `to`. It is not sent once `staleAfterHours` have passed since the window closed.

- **Input.** Every entry listed in the window with a document, ordered for the writer by tier (an entry listed without a tier counts as 0), then whether it was already sent to the channel, then the newest. The first 40 come with their reading: origin, version, headline, summary, the main points, and the discussion's summary. A point's note travels beside it as an `inference`, which the prompt says is the earlier reading's judgment, not the source's words. The rest come with their headline alone: a day has had about 30 listed entries at most so far, and anything past 40 weighs less than all of the first 40, so it is what the brief leaves out first. No original text is read.
- **Readers.** `profile` takes the same profile the sources take (`@tracker/editorial`): who the readers are, the topics they follow and the products they use. Absent, the editorial defaults, as for a source given none.
- **A quiet day.** A window with no entry of tier 1 or more is `nothing` (`quiet_window`) without a model call. An empty answer (no headline and no section) is `nothing` too, but only on a day without an entry of tier 2 or 3, the one case the prompt allows it; on any other day it is `invalid_response`, retried and, past the attempts, an incident. A headline without a section is `invalid_response` on any day. Nothing is published or sent for a quiet day.
- **The prompt** lists the tier-3 items as `must_cover`, which the brief must all cover, and asks for the day's biggest story first, the other stories grouped by theme across products, each paragraph linking the items it uses by their number, and a length read in two to three minutes on a phone. It is one `deep` call whose limit is the time left before the engine's deadline.
- **The answer** is a headline and up to ten sections of one paragraph each. Prose is cleaned of URLs and markup (`cleanModelText`) but never cut. An item number the prompt did not give is dropped, and a link label is the item's headline, cut between words at 48 characters. A headline or every section that cleans away is `invalid_response`, which the engine retries.

## Lengths

Asked for in the prompt, never enforced by cutting. Each range is the reading time over a reading speed: about 400 Chinese characters, 450 Japanese characters or 220 English words a minute. In Chinese and Japanese a Latin word, number or code identifier counts as two characters, the time it takes to read, so a day heavy with identifiers does not spend its budget on spelling. `readingLength(text, locale)` counts the same way.

| Locale | Daily brief (2–3 min) | Weekly report (5–10 min) | Headline | Section heading |
| --- | --- | --- | --- | --- |
| `zh-CN` | 800–1,200 characters | 2,500–4,500 characters | 30 | 12 |
| `ja` | 900–1,300 characters | 2,800–5,000 characters | 35 | 14 |
| `en` | 450–650 words | 1,100–2,200 words | 12 words | 5 words |

The daily brief's first paragraph opens on the biggest story in two or three sentences, at most 15% of the upper bound; every other paragraph runs at most 20%.

## Offline

`offlineIssue(prompt, locale)` answers a digest prompt without a network: one section on the weightiest item, citing it, in the deployment's locale, or no section when no item has a tier. It returns null for any other prompt, so a deployment's offline model can try it beside the sources' offline answers.
