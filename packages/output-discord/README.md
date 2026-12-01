# @tracker/output-discord

The Discord webhook output.

```ts
discord({ webhookSecret: "DISCORD_NEWS" }): Output
```

- `send(message, ctx)` renders the entry's document as one embed and posts it with `?wait=true`, so Discord answers with the stored message. Its id is returned as `providerMessageId`.
- `notice(notice, ctx)` posts a maintainer status card. It is for the deployment's maintainer output only, never for news.
- The webhook URL is read from `ctx.secrets` by name on every call. It must be `https` on `discord.com` (or `ptb.`, `canary.`, `discordapp.com`) under `/api/webhooks/`; a `thread_id` query is kept. The URL is never logged and never appears in an error: errors carry the secret's name, the HTTP status and Discord's numeric error code only, and no `cause` from the transport.

## Card layout

The renderer is a pure function, `renderCard(message, locale)`. It renders the closed block vocabulary and never looks at which source the entry came from.

| Part | Content |
| --- | --- |
| Author line | The tier's label (`site.tier.N`) |
| Accent colour | By tier: grey, blue, orange for 1, 2, 3 |
| Title | The headline, linked to `message.detailUrl`; falls back to the entry title |
| Description | `card.summary` followed by the summary |
| `points` field | Named by the block's title or `card.points`. One `- ` line per item, with `**label** · ` when the item has one and its note beneath as `-#` subtext |
| `discussion` field | `card.discussion`: the summary, then one line per stance with its quote as subtext |
| `quote` field | `card.quote`: the text as a `> ` quote, its source as subtext |
| Link fields | `card.readOriginal` with `document.links.source` (or `entry.url` when that cannot be shown), and `card.openDiscussion` with `document.links.discussion` |
| Footer | `card.via` with the attribution, when there is one |
| Timestamp | `entry.publishedAt`; Discord shows it in each reader's own time zone |

Carried over from the predecessor's tuned card:

- Fields are never inline, so the card reads top to bottom on a phone.
- One blank line (a newline and a zero-width space, which Discord does not trim) separates the summary from the first field and the last block from the links. A spacer field leaves too much air.
- The links are the last fields: a reader who skipped the body scrolls to the bottom for them, and a footer cannot hold a link. The link text is the address without its scheme, which a reader recognises.
- An item and its note are kept or dropped together, so a cut never shows a point without its reading.
- Code spans are stripped from the title, where Discord shows the backticks.

## Escaping

Every link on the card comes from a program-owned field. Document text is cleaned before it is placed:

- Whitespace collapses to one line; control and bidirectional formatting characters are removed.
- `@` is followed by a zero-width space, so `@everyone`, `@here` and names cannot mention. `<` is escaped, so `<@id>`, `<@&id>`, `<#id>` and timestamps cannot form. `allowed_mentions` is `{ "parse": [] }` on every payload as well.
- `http://`, `https://` and `www.` get a zero-width space, so no address in text is linked.
- `\ * _ ~ \` | [ ] < > #` are escaped, so text cannot open a masked link, a spoiler, a heading, a quote, a subtext line or a code fence. A balanced code span of up to 200 characters passes through.
- A leading list marker (`-`, `+`, `*`, `1.`) is broken so text cannot start a list.
- Addresses have `(` and `)` percent-encoded, so they cannot close a masked link early; only `http(s)` addresses without credentials are shown.
- The author line and the footer render no markdown, so their text is cleaned, unmentioned and unlinked but not escaped (an escape would show).

## Limits

From Discord's [embed limits](https://docs.discord.com/developers/resources/message#embed-object-embed-limits), checked 2026-12-01:

| Part | Discord's limit | This card |
| --- | --- | --- |
| Title | 256 | 256 |
| Description | 4096 | 2000 |
| Fields | 25 | 25 |
| Field name | 256 | 256 (a block title at most 100) |
| Field value | 1024 | 1000 |
| Footer text | 2048 | the label and 128 of attribution |
| Author name | 256 | the tier label |
| Title, description, field names and values, footer and author name together | 6000 | 6000 |

The lower values keep the card readable on a phone. Lengths are measured in UTF-16 code units after escaping, which is never less than the characters Discord counts. A cut never splits an escape or a grapheme and ends with `…`. Discord also rejects an empty or whitespace-only name or value, so an empty part is left out.

When the content is too long, it is shortened in a fixed order:

1. The title, tier, footer and links are always kept (their own caps keep them well under the total).
2. The summary takes what it needs, up to 2000.
3. The blocks follow in document order. A block that does not fit whole in what remains is shortened (whole items dropped from its end, or its first text cut with `…` when not even one item fits), and every block after it is dropped. Blocks past the 25th field are dropped too.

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
