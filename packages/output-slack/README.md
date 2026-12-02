# @tracker/output-slack

The Slack output: a Block Kit renderer with its limits, and a transport that is injected.

```ts
slack({ transport: incomingWebhook({ webhookSecret: "SLACK_NEWS" }) }): Output
slack({ transport: myTransport }): Output
```

- `send(message, ctx)` renders the entry's document as one message and hands it to the transport. It returns the transport's message id as `providerMessageId`.
- `notice(notice, ctx)` renders a maintainer status message and hands it to the same transport. It is for the deployment's maintainer output only, never for news.
- `renderMessage(message, locale)` and `renderNotice(notice, now)` are pure, and `assertWithinLimits(payload)` runs on every payload before it reaches a transport.

## Transports

```ts
type SlackTransport = (payload: SlackPayload, ctx: OutputContext) => Promise<string | null>;
```

A transport delivers one rendered payload and returns the message id, or `null` when the channel gives none. The renderer, the limits and the error contract stay here, so a platform that reaches Slack another way supplies only a transport, in its composition file. Examples are a relay that posts for it, or its own messaging service.

A transport's failure is an `AppError` whose code says what is known:

- A failure that proves nothing was posted is permanent or retryable as its code says. Examples are `secret_missing`, `invalid_config`, `rate_limited` and `upstream_unavailable`.
- A failure that leaves it open is `outcome_unknown`.
- Anything other than an `AppError` is turned into `outcome_unknown`. The engine never retries an ambiguous send, so a message is never posted twice.

### `incomingWebhook({ webhookSecret })`

Posts to a Slack incoming webhook.

- **The URL.** It is read from `ctx.secrets` by name on every call. It must be `https://hooks.slack.com/services/…`, with no port, credentials, query or fragment.
- **How it posts.** It goes through `ctx.fetch` with `redirect: "error"`, because the URL carries its token, plus a 10 s timeout and a 64 KiB answer cap.
- **What stays private.** The URL is never logged and never appears in an error. Errors carry the secret's name, the HTTP status and Slack's error string only, and no `cause` from the transport.
- **No message id.** An incoming webhook answers `200` with a plain `ok` and no id, so `providerMessageId` is always `null`.

| What happened | Code | Kind |
| --- | --- | --- |
| The secret is missing | `secret_missing` | permanent |
| The secret is not a Slack webhook URL | `invalid_config` | permanent |
| The guarded fetch refused the address before connecting | `address_blocked` | permanent |
| The message would break a limit | `internal` | permanent |
| HTTP 429 | `rate_limited` | retryable, with `details.retryAfterMs` from the `Retry-After` header |
| HTTP 5xx (`rollup_error`) | `upstream_unavailable` | retryable |
| Any other non-2xx status (`invalid_payload`, `action_prohibited`, `channel_not_found`, `channel_is_archived`, a redirect) | `upstream_rejected` | permanent, with `details.status` and `details.slackError` |
| A redirect, refused by the guarded fetch | `upstream_rejected` | permanent |
| No answer: a timeout, a dropped connection, any other transport error | `outcome_unknown` | ambiguous |

Slack documents a rate of about one message per second per webhook, with short bursts allowed. A route's `paceMinutes` keeps a deployment well under it.

## Message layout

The renderer renders the closed block vocabulary and never looks at which source the entry came from.

| Block | Content |
| --- | --- |
| Section | The headline in bold, linked to `message.detailUrl`. It falls back to the entry title. |
| Context | The tier's label (`site.tier.N`), `entry.publishedAt` as `<!date^…^{date_short_pretty} {time}|…>` (Slack shows it in each reader's own time zone), and `card.via` with the attribution when there is one |
| Section | `card.summary` in bold, followed by the summary |
| One section per block | `points`: the block's title or `card.points`, then one `• ` line per item, with `*label* · ` when the item has one and its note beneath in italics. `discussion`: `card.discussion`, the summary, then one line per stance with its quote beneath. `quote`: `card.quote`, the text as a `> ` quote and its source. |
| Context | `card.readOriginal` with `document.links.source` (or `entry.url` when that cannot be shown), and `card.openDiscussion` with `document.links.discussion`. The link text is the address without its scheme. |

- The top-level `text`, the fallback that notifications and screen readers use, is the headline.
- `unfurl_links` and `unfurl_media` are `false`, so the original's preview never crowds the message.
- A maintainer notice is a 🚨 or ✅ mark with the title in bold, the body, and the time. It has no link.

## Escaping

Every link in a message comes from a program-owned field. Every text object is `mrkdwn` with `verbatim: true`, so Slack does not turn plain text into links, channel names or mentions. Document text is also cleaned before it is placed:

- Whitespace collapses to one line, and control and bidirectional formatting characters are removed.
- `&`, `<` and `>` become `&amp;`, `&lt;` and `&gt;`, as Slack requires. Text therefore cannot form `<url|text>`, `<@user>`, `<!here>`, `<!channel>`, `<!everyone>` or `<!date…>`.
- `@` is followed by a zero-width space, so typed `@here` and `@channel` stay text.
- `http://`, `https://` and `www.` get a zero-width space, so no address in text is linked.
- mrkdwn has no escape character. A zero-width space before `*`, `_`, `~` and `` ` `` keeps text from opening bold, italic, strike or code. This only affects how the text looks; the three entities above are what keep links and mentions out.
- Addresses:
  - Only `http(s)` addresses without credentials are shown.
  - `|`, `<` and `>` are percent-encoded, so an address cannot end its link early.
  - `&` is written as `&amp;`.

## Limits

From Slack's Block Kit reference and the `chat.postMessage` page, checked 2026-12-02:

| Part | Slack's limit | This message |
| --- | --- | --- |
| Blocks per message | 50 | 50, the links kept last |
| A text object | 3000 | the title 200, the summary 2000, each block 1000 |
| Context elements | 10 | at most 3 |
| Top-level `text` | 4,000 recommended | 300 |

Lengths are measured in UTF-16 code units after escaping, which is never less than the characters Slack counts. A cut never splits an entity or a grapheme, and it ends with `…`. Slack rejects an empty text object, so an empty part is left out.

When the content is too long, it is shortened in a fixed order:

1. The title, the context line and the links are always kept.
2. The summary takes what it needs, up to 2000.
3. The blocks follow in document order. A block that does not fit whole is shortened, and every block after it is dropped:
   - Whole items are dropped from its end.
   - When not even one item fits, its first text is cut with `…`.
   - Blocks past the 50-block limit are dropped too.
