# @tracker/output-discord

The Discord webhook output.

```ts
discord({ webhookSecret: "DISCORD_NEWS" }): Output
```

- `send(message, ctx)` renders the entry as one card and posts it with `?wait=true`, so Discord answers with the stored message. Its id is returned as `providerMessageId`, which the delivery records. Without `wait`, Discord answers `204` with no body, even for a message it failed to save.
- `message.updated` marks a post that is an updated version of an entry already posted, which an operator's re-read with delivery `send` makes: the line `card.updated` (zh-CN `🔄 内容已更新`) goes above the card, before a submitter's line.
- `digest(message, ctx)` posts one digest issue as one message ([Issue layout](#issue-layout)), with `?wait=true` like `send`.
- `notice(notice, ctx)` posts a maintainer status card. It is for the deployment's maintainer output only, never for news.
- The webhook URL is read from `ctx.secrets` by name on every call. It must be `https` on `discord.com` (or `ptb.`, `canary.`, `discordapp.com`) under `/api/webhooks/` or `/api/v<n>/webhooks/`; a `thread_id` query is kept. The URL is never logged and never appears in an error: errors carry the secret's name, the HTTP status and Discord's numeric error code only, and no `cause` from the transport.
- Every request also carries `?with_components=true`. A webhook that no application owns, which is what a channel's Integrations page creates, ignores a message's `components` without it. Discord still answers with success, so the card arrives without its buttons. Link buttons need no bot to handle a click.
- Every request names API v10 (`/api/v10/webhooks/…`). A webhook URL as Discord hands it out has no version, and Discord routes such a path to its default, a deprecated version whose documentation does not mention `with_components`. A secret that already names a version is sent to v10 too.

## Card layout

The renderer is a pure function, `renderCard(message, locale)`. What the card shows of the document is the engine's `outline(document)`, the same rule on every channel. The renderer never looks at which source the entry came from, and never shows the tier.

| Part | Content |
| --- | --- |
| Message text | `card.updated` for an update posted anew, then, for a reader's submission, `card.submittedBy` with the attribution, above the card, the way a person posts a link |
| Author line | `message.origin`: the source's name, with its icon when it has one. For a discussion of someone's piece (the document has a discussion link), also `card.articleOn` with the source link's host |
| Title | The headline, linked to `message.detailUrl`; falls back to the entry title |
| Accent colour | One colour for every card |
| Description | The parts below, an empty line between each |
| Summary | The summary, with no label |
| Points | Each group is headed by its label after its mark (`⚠️ **Breaking**`), or, for unlabelled points, by the block's title or `card.points`, in bold. One `- ` line per point, with no label on the point |
| A reading | A point's note, as a `> ` quote right under that point, opened by a renderer-supplied 💡 and `card.insight` in bold |
| Comments | `card.comments` in bold, then the discussion's summary. Its stances are on the entry page |
| Buttons | Link buttons: `card.source` (🔗) to `document.links.source`, or `entry.url` when that cannot be shown, and `card.thread` (💬) to `document.links.discussion` |

- A card shows every point with its reading. When the description would pass Discord's 4096, points go from the end, each with its reading, until it fits; the summary and the comments always stay.
- The entry page is the title link, so there is no separate button for it.
- There is no timestamp: Discord shows when the message arrived.
- A label's own trailing space is kept outside the bold, because Markdown does not close `**` after a space.
- Code spans are stripped from the title, where Discord shows the backticks.

## Issue layout

`renderIssue(message, locale)` is pure, like `renderCard`. An issue is one message with one embed; the whole issue is on the site, and the message is its readable short form.

| Part | Content |
| --- | --- |
| Title | The digest's title and the day its window closes on (`日报 · 12月16日 周三`), linked to the issue page |
| Description | The lede when there is one, then each section: its heading in bold, its paragraph, and a `↳` line of masked links to the entries the paragraph uses. The issue's headline is not shown; the title names the issue by its day |
| Button | `card.readIssue` (📰) to the issue page |

- The writer keeps an issue far below the description's 4096. If one would still not fit, sections go from the end until it does. When not even the first section fits, it goes whole with fewer of its links, from the end; when its text alone is too long, the description holds only the lede, or is left out, and the message is the title and the button. A paragraph or lede is never cut, an issue always goes out, and the button and the title lead to the whole issue.
- Every piece of text is cleaned and escaped as below; every link comes from the issue message, whose URLs the engine builds from the site's origin.

## Escaping

Every link on the card comes from a program-owned field. Document text is cleaned before it is placed:

- Whitespace collapses to one line; control and bidirectional formatting characters are removed.
- `@` is followed by a zero-width space, so `@everyone`, `@here` and names cannot mention. `<` is escaped, so `<@id>`, `<@&id>`, `<#id>` and timestamps cannot form. `allowed_mentions` is `{ "parse": [] }` on every payload as well.
- `http://`, `https://` and `www.` get a zero-width space, so no address in text is linked.
- `\ * _ ~ \` | [ ] < > #` are escaped, so text cannot open a masked link, a spoiler, a heading, a quote, a subtext line or a code fence. A balanced code span of up to 200 characters passes through.
- A leading list marker (`-`, `+`, `*`, `1.`) is broken so text cannot start a list.
- Addresses have `(` and `)` percent-encoded; only `http(s)` addresses without credentials are used, for the title, the icon and the buttons.
- The author line and the button labels render no markdown, so their text is cleaned, unmentioned and unlinked but not escaped (an escape would show).

## Limits

From Discord's [embed limits](https://docs.discord.com/developers/resources/message#embed-object-embed-limits) and [button](https://docs.discord.com/developers/components/reference#button) reference, checked 2026-12-03:

| Part | Discord's limit | This card |
| --- | --- | --- |
| Message text | 2000 | the submitter line |
| Title | 256 | 256 |
| Author name | 256 | 256: the source's name (128) and the byline |
| Description | 4096 | the summary (600), each point (300), each reading (300) and the comments (400); trailing points are dropped beyond 4096 |
| All embed text | 6000 | the title, the author name and the description, at most 4608 |
| Buttons in a row | 5 | 2 at most |
| Button label | 80 | the locale's label |
| Button URL | 512 | longer addresses are not linked |

The lower values keep the card readable on a phone. Lengths are measured in UTF-16 code units after escaping, which is never less than the characters Discord counts. A cut never splits an escape or a grapheme. It backs off to the last space or clause mark when one lies in the second half of what fits (`clipTokens` from `@tracker/kernel`), and it ends with `…` unless it ends a sentence. Discord rejects an empty or whitespace-only text, so an empty part is left out.

`assertWithinLimits` checks every payload before it is sent, so a rendering bug fails the delivery (`internal`) instead of reaching Discord.

## Failure classes

The engine never retries an ambiguous send, so a send is reported retryable only when Discord's answer proves the message was not created.

| What happened | Code | Kind |
| --- | --- | --- |
| The secret is missing | `secret_missing` | permanent |
| The secret is not a Discord webhook URL | `invalid_config` | permanent |
| The guarded fetch refused the address before connecting | `address_blocked` | permanent |
| The card would break a limit | `internal` | permanent |
| HTTP 429 | `rate_limited` | retryable, with `details.retryAfterMs` from `retry_after` (seconds, with decimals) or the `Retry-After` header |
| HTTP 5xx | `upstream_unavailable` | retryable |
| Any other non-2xx status (4xx, a redirect) | `upstream_rejected` | permanent, with `details.status` and `details.discordCode` |
| A redirect, refused by the guarded fetch (`redirect: "error"`, because the URL carries the token) | `upstream_rejected` | permanent |
| No answer: a timeout, a dropped connection, any other transport error | `outcome_unknown` | ambiguous |
| A 2xx whose body cannot be read, is not JSON or has no message id | `outcome_unknown` | ambiguous |

Rate limit behaviour is from Discord's [rate limits](https://docs.discord.com/developers/topics/rate-limits) page, and `wait` from [Execute Webhook](https://docs.discord.com/developers/resources/webhook#execute-webhook).
