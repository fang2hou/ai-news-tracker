# @tracker/digest

The digests' writers: what each asks the model, and how its answer becomes an issue. The engine owns the schedule, the issue record, leases, retries, publishing and the send ([design](../../docs/design.md#digests)); this package owns the prompts and the shape of the answer.

```ts
daily({ to: "news", closesAt: "07:30", publishAfterMinutes: 30, staleAfterHours: 4 }); // a Digest
daily({ ..., llm: models(DIGEST_MODELS) }); // with its own model client
```

## The daily brief

`daily(options)` is the digest `daily`, titled 日报 / 日報 / Daily brief. Its window closes every day at `closesAt` in the deployment's time zone; it is written then, published `publishAfterMinutes` later, and sent to the output `to`. It is not sent once `staleAfterHours` have passed since the window closed.

- **Input.** Every entry listed in the window with a document, ordered for the writer by tier (an entry listed without a tier counts as 0), then whether it was already sent to the channel, then the newest. The first 40 come with their reading: origin, version, headline, summary, the main points with their notes, and the discussion's summary. The rest come with their headline alone. No original text is read.
- **A quiet day.** A window with no entry of tier 1 or more is `nothing` (`quiet_window`) without a model call, and so is an answer with no section. Nothing is published or sent.
- **The prompt** asks for the day's biggest story first, the other stories grouped by theme across products, each paragraph linking the items it uses by their number, and a length read in two to three minutes on a phone. It is one `deep` call whose limit is the time left before the engine's deadline.
- **The answer** is a headline and up to ten sections of one paragraph each. Prose is cleaned of URLs and markup (`cleanModelText`) but never cut. An item number the prompt did not give is dropped, and a link label is the item's headline, cut between words at 48 characters. A headline or every section that cleans away is `invalid_response`, which the engine retries.

## Lengths

Asked for in the prompt, never enforced by cutting. Each range is the reading time over a reading speed: about 400 Chinese characters, 450 Japanese characters or 220 English words a minute. A Latin word's letters and digits count as characters in Chinese and Japanese.

| Locale | Daily brief (2–3 min) | Weekly report (5–10 min) | Headline | Section heading |
| --- | --- | --- | --- | --- |
| `zh-CN` | 800–1,200 characters | 2,500–4,500 characters | 30 | 12 |
| `ja` | 900–1,300 characters | 2,800–5,000 characters | 35 | 14 |
| `en` | 450–650 words | 1,100–2,200 words | 12 words | 5 words |

The daily brief's first paragraph runs at most 30% of the upper bound and every other paragraph at most 20%, so the biggest story gets room and the others stay short.

## Offline

`offlineIssue(prompt, locale)` answers a digest prompt without a network: one section on the weightiest item, citing it, in the deployment's locale, or no section when no item has a tier. It returns null for any other prompt, so a deployment's offline model can try it beside the sources' offline answers.
