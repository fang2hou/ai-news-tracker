# @tracker/output-slack

The Slack output: a Block Kit renderer with its limits, and a transport that is injected.

```ts
slack({ transport: incomingWebhook({ webhookSecret: "SLACK_NEWS" }) }): Output
slack({ transport: myTransport }): Output
slack({ transport, container: false }): Output
```

- `send(message, ctx)` renders the entry's document as one message and hands it to the transport. It returns the transport's message id as `providerMessageId`.
- `message.updated` marks a new post of an entry already posted, which an operator's re-read with delivery `send` makes: `card.updated` goes before the byline in the subtitle.
- `notice(notice, ctx)` renders a maintainer status message and hands it to the same transport. It is for the deployment's maintainer output only, never for news.
- `renderMessage(message, locale, { container })` and `renderNotice(notice, now)` are pure, and `assertWithinLimits(payload)` runs on every payload before it reaches a transport.
- `container` (default `true`) puts each message in one container block. `false` sends the same blocks without the frame. It is the one switch to turn off if a workspace or webhook refuses the container.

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

The renderer shows the engine's `outline(document)`, the same rule on every channel. It never looks at which source the entry came from, and never shows the tier.

| Part | Content |
| --- | --- |
| Container header | `message.origin`: the source's name, with its icon when it has one. Its subtitle is `card.submittedBy` with the attribution for a reader's submission, or `card.articleOn` with the source link's host for a discussion of someone's piece |
| Title | The headline in bold, falling back to the entry title |
| Summary | The summary, with no label |
| Points | One block per group: its heading (`⚠️ *Breaking*`, the label after its mark, or the block's title or `card.points` when unlabelled), then the points as a bullet list with no label on each point |
| A reading | A point's note, as a quote right under that point, opened by 💡 and `card.insight` in bold. A quote keeps the full width, so it wraps no sooner than the point |
| Comments | `card.comments` in bold, then the discussion's summary. Its stances are on the entry page |
| Buttons | 📖 `card.details` (primary) to `message.detailUrl`, 🔗 `card.source` to `document.links.source` (or `entry.url` when that cannot be shown), and 💬 `card.thread` to `document.links.discussion` |

- A message shows every point with its reading. When Slack would refuse the blocks, as when there are more groups than a container holds, points go from the end, each with its reading, until it fits.
- Each part is its own `rich_text` block, and every part but the last ends on an empty line. Inside a container, blocks sit flush against each other.
- Without the container, the title leads as Slack's own `header` block when it fits one (plain, no inline code, at most 150 characters), falling back to the bold rich text title otherwise since `header` cannot carry formatting or go past that length. Then the source, its icon and the subtitle as a context line, then the same blocks, then a divider before the buttons when there is a body to separate from them.
- The top-level `text`, the fallback that notifications and screen readers use, is the headline and the summary.
- `unfurl_links` and `unfurl_media` are `false`, so the original's preview never crowds the message.
- A maintainer notice is a 🚨 or ✅ mark with the title in bold, the body, and the time. It has no link.

## When Slack refuses a block

Slack answers a block it does not accept with `400 invalid_blocks`. The transport turns that into `upstream_rejected` (permanent), with `details.slackError`. The engine records it as the output's delivery incident: it appears on the status page and is announced on the maintainer output. Nothing is retried, and nothing else is posted to the news channel. If it is the container that a workspace refuses, `container: false` in the composition turns it off.

## Escaping

Every link in a message comes from a program-owned field.

- **Rich text** (the title, summary, points, readings and comments) is shown as written. Slack reads no markup in a rich text element, so `&`, `<`, `*` and `_` need no escape.
  - Whitespace collapses to one line, and control and bidirectional formatting characters are removed.
  - A balanced code span becomes a code element.
  - `@` is followed by a zero-width space, and `http://`, `https://` and `www.` get one too, so a client never turns text into a mention or a link.
- **Plain text** (the container's header, the flat layout's `header` block, button labels, alt text) is cleaned the same way and not escaped, because an escape would show.
- **mrkdwn**, used only by the flat context line, the fallback `text` and notices, is `verbatim: true`:
  - `&`, `<` and `>` become entities;
  - `@`, addresses and `*`, `_`, `~` and `` ` `` are broken with a zero-width space.
- Addresses are used only when they are `http(s)` without credentials.

## Limits

From Slack's Block Kit reference and the `chat.postMessage` page, checked 2026-12-03:

| Part | Slack's limit | This message |
| --- | --- | --- |
| Blocks per message | 50 | 1 container, or without it the header, the source line, the summary, one block per group, the comments, a divider and the buttons |
| Blocks in a container | 10 | the title, the summary, one per group, the comments and the buttons |
| Container title and subtitle | 150 each | the source's name (100) and the byline |
| A `header` block's text | 150 | the headline, plain and with no inline code, else the bold rich text title instead (200) |
| A section or rich text part | 3000 for a section; none documented for rich text, held to 3000 here | the summary 600, each point 300, each reading 300, the comments 400; a run of points longer than 3000 is split into lists |
| Context elements | 10 | at most 3 |
| Button text | 75 | the mark and the locale's label |
| Button URL | 3000 | addresses up to 2048 |
| Top-level `text` | 4,000 recommended | the headline (200) and the summary (600) |

Lengths are measured in UTF-16 code units, which is never less than the characters Slack counts. A cut never splits a grapheme, an entity or a code span. It backs off to the last space or clause mark when one lies in the second half of what fits (`clipTokens` from `@tracker/kernel`), and it ends with `…` unless it ends a sentence. Slack rejects an empty text, so an empty part is left out.

Each text is cut on its own. The only part ever dropped is a point with its reading, from the end, when the message would break a block count; Slack documents no limit on a message's total length (`msg_blocks_too_long` names none).
