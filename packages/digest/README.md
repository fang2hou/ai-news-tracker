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

## The weekly report

`weekly(options)` is the digest `weekly`, titled 周报 / 週報 / Weekly report, on the site only. Its window closes on `weekday` at `closesAt`; writing starts `writeAfterMinutes` later and the report comes out `publishAfterMinutes` after the close, or as soon as it is written. It takes the same `profile` and `llm` as the daily brief.

It is written in steps, one per lease, because a week's original texts do not fit one model call in one queue consumer's run (the week of 2026-12-07 held 117 tiered items with about 1.9 million characters of originals). Every step that writes prose reads originals.

1. **Plan.** One `deep` call over every item listed in the window, whatever its source (Changelog, Hacker News or the owner's submissions) or tier, read at writing time and nothing prepared during the week. The items come as a compact index in the order they were listed, oldest first, numbered once for the whole report: each with its local listing time, its publication time where the source knows it, whether it is a release (an entry of a source whose entries are releases, `Source.releases`) or a story, origin, version, importance, sent, the reading's headline and the first sentence of its summary, and `original: false` when it has no kept original. Tier is information for the planner, not a filter; the readings serve only to choose, resolve and group. The plan reads the week in order and settles it: a correction, rollback, fix or later release supersedes what an earlier item said, whatever either item's tier, several releases of one product are told as where the product ended the week, and a story and its later developments are one topic. It then keeps only what clears a high bar of impact on a working engineer: covering every notable item is not a goal, and importance is a hint, not a quota. A release is of a tool the readers chose to follow, so its breaking changes and required steps are never dropped, however small the tool; its other changes clear the bar on their own. An item without an original may settle what is true but is never placed. The answer is the week's line (one English sentence of direction for the writers), up to six sections, each an English working heading, an English focus and up to eight items, the most important development first, and the items it dropped: each superseded item with the item that replaces it, and each tier-3 item left below the bar, with a short reason. A tier-3 item the plan neither places nor drops is logged as `digest.weekly.unjudged`. Nothing in the plan reaches the reader verbatim. A week without a listed item is `nothing` (`quiet_window`) without a call, and so is a plan that places nothing.

   The plan is repaired, never refused, and each repair logs `digest.weekly.plan_repaired`: an item both placed and superseded by another placed item leaves its section; a superseded item whose replacement is missing, itself or not placed keeps its placement, or is below the bar when it was not placed; an item without an original leaves its section; and a section left empty is removed. Two placed items with no drop between them both stay.

   The draft keeps a snapshot of every item the later steps need (the placed items, the dropped ones and their replacements): its number, title, evidence reference and the citation label it was planned with. Every later step and the issue's links resolve against that snapshot, so a reading redone during the writing changes nothing in the report.
2. **Sections.** One `deep` call per section over its items' originals (`Source.original`, read by the snapshot's evidence reference): the page, post or release notes and the comments read with them, never a reading. Each item gets up to 16,000, 8,000 or 4,000 characters by its tier, a quarter of it at most for comments, and a section's items share 60,000 at most. A cut ends at a paragraph or sentence when one lies in the last fifth and is marked `truncated`, as is an original the source itself kept only the start of. The report is written as one piece: each writer gets the week's line, the whole outline with what each section owns, the titles of the dropped items and why, and the sections already written, so it neither repeats, contradicts nor brings back what another section owns or the plan dropped. No step rewrites or summarizes a finished section. The first section written also writes the headline and a two-or-three-sentence lede, from that section's originals alone. Each section's reader-facing heading is written by its step in the deployment's locale; the working heading never reaches the reader. Items are cited by the plan's numbers; every paragraph must cite at least one of its section's items, and an answer with an uncited paragraph, or without a heading, text or headline, is retried as an invalid answer. On the step's last attempt the writer keeps what it can instead of failing the report: it drops uncited paragraphs (`digest.weekly.uncited_paragraphs`), and skips a section left with nothing usable or whose answer is still malformed (`digest.weekly.section_skipped`). Every tier-3 item of a section should be cited in one of its paragraphs; one left uncited is logged as `digest.weekly.uncited`. A section whose originals are all gone is passed over. A draft the step cannot read back starts the report over from the plan (`digest.weekly.draft_malformed`).
3. **The issue.** After the last section the body is the headline, the lede and the sections, each paragraph linking its items. The model is every model the steps used.

**What this design gives up:**

- **The choice of stories rests on readings.** An item whose reading misjudged its weight, or whose correction the reading missed, is grouped, dropped or kept on that judgment.
- **The tail of a long original is cut.** The start of an article or of release notes carries what matters most, and the cap keeps a section's call the size of a morning brief's.
- **A section is written from its own originals.** It knows the other sections only by the outline and by their finished text, so a link across sections is only as good as the plan's focus.
- **The lede rests on the lead section's originals.** It may name only that development, not the other sections' details.

No step reads another step's summary of an original: the plan's focus is an editor's direction in English, which the prompt says is not a source.

## Lengths

Asked for in the prompt, never enforced by cutting. Each range is the reading time over a reading speed: about 400 Chinese characters, 450 Japanese characters or 220 English words a minute. In Chinese and Japanese a Latin word, number or code identifier counts as two characters, the time it takes to read, so a day heavy with identifiers does not spend its budget on spelling. `readingLength(text, locale)` counts the same way.

| Locale | Daily brief (2–3 min) | Weekly report (5–10 min) | Headline | Section heading |
| --- | --- | --- | --- | --- |
| `zh-CN` | 800–1,200 characters | 2,000–4,000 characters | 30 | 12 |
| `ja` | 900–1,300 characters | 2,250–4,500 characters | 35 | 14 |
| `en` | 450–650 words | 1,100–2,200 words | 12 words | 5 words |

The daily brief's first paragraph opens on the biggest story in two or three sentences, at most 15% of the upper bound; every other paragraph runs at most 20%. The weekly report's lede runs at most 6% of its upper bound; the rest is shared among the sections, the lead taking one and a half shares and every other section one, and each section's writer is given its share. A section's ceiling is cut by 15% of the report's, because models run past the length they are asked for and the whole report must stay inside its range; a section runs one to three paragraphs, which the answer's schema holds.

## Offline

`offlineIssue(prompt, locale)` answers a digest prompt without a network: one section on the weightiest item, citing it, in the deployment's locale, or no section when no item has a tier. For the weekly report it plans one section on the weightiest item and writes it from that item's original. It returns null for any other prompt, so a deployment's offline model can try it beside the sources' offline answers.
