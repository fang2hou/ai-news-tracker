# @tracker/source-submissions

Reader submissions: a reader sends a link and an optional note, the engine reads the page and judges it on the editorial rubric with a reason for each score, and a declined submission can be published anyway by someone the platform identified.

```ts
submissions({ access: { passphraseSecret: "SUBMISSIONS_PASSPHRASE" } }); // the form asks for a passphrase
submissions({ access: "identity", minImportance: 4 }); // identified requests only
```

The options are validated when the source is built. An invalid configuration throws `invalid_config` at startup, and unknown keys are rejected.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `access` | Required | `{ passphraseSecret, mcpTokenSecret? }`: the form asks for the passphrase held in `passphraseSecret`, compared in constant time, and the MCP endpoint exists only with `mcpTokenSecret`, whose value callers send as a bearer token. `"identity"`: only requests the platform identified may submit, on the form and over MCP. |
| `minImportance` | 3 | The importance a submission needs to be published and sent: the predecessor's `push.submission.gate_min_importance`. |
| `recentLimit` | 50 | How many submissions are remembered, newest first. |
| `read` | `{ evidenceChars: 12000, pageBytes: 1048576, pageTimeoutMs: 10000 }` | The page one reading sends at most (the predecessor's gate excerpt), and the bounds of the fetch. |
| `profile` | Readers: software and machine learning engineers who are passionate about AI and use it in their daily development. Topics: AI engineering, coding agents, model releases, developer tools. Products: Codex, Claude, GLM, Antigravity. | Who the readers are and what they follow, from `@tracker/editorial`. `readers` completes the prompt's opening sentence ("a news site read by …"); the prompt includes the lists. |

## Actions

The source has no poll. Entries arrive through its actions, behind the site's write boundary (same-origin form posts only). Both take `application/x-www-form-urlencoded` and answer with a 303 back to the page, so a reload never posts again.

| Action | Takes | Does |
| --- | --- | --- |
| `submit` | `url`, `note` (optional, at most 4,000 characters), `passphrase` on a passphrase deployment | Checks who may submit, keeps the link in its one form (below) and proposes it. A new link is also remembered in the recent list. The page comes back with `?url=` and the row's anchor. A wrong or missing passphrase comes back with `?error=passphrase`, a link that is not a public page with `?error=url`, and a passphrase the platform does not hold, or a missing identity on an identity deployment, with `?error=unavailable`. Each of these keeps the URL that was typed. |
| `force` | `url` | Needs an identity: without one it answers 403 and changes nothing. With one, it asks the engine to `promote` the entry (see ARCHITECTURE.md) and comes back to the page showing it. |

Neither fetches the link or calls a model: the engine reads the entry on its normal path.

### The link

From the predecessor's `publicPageTarget`, `canonicalPageUrl` and `canonicalItemUrl`:

- **Taken:** a credential-free `http` or `https` address on its default port, at most 2,048 characters, whose host is a dotted name.
- **Refused:** an address literal, a numeric top-level label, a name reserved for local use (`localhost`, `local`, `internal`, `home.arpa`, `test`, `invalid`, `example`), whitespace, backslashes and control characters. The guarded fetch checks where the name resolves when the page is read.
- **Kept form:** no fragment, no `utm_*` parameters, the parameters sorted, the host in lower case. Two spellings of one page are one entry.
- **X posts:** a post on `x.com` or `twitter.com` (any handle, casing or `mobile.`/`www.` host) is kept as `https://x.com/i/status/<id>`.

The kept form is the entry's key and its `url`.

### MCP

The `mcp` action is a Model Context Protocol endpoint at `/s/submissions/mcp`, mounted on an identity deployment and on a passphrase deployment with `mcpTokenSecret` (`src/actions/mcp.ts`). It was written against the specification's own schema files for 2026-07-28 and 2025-11-25.

- **Transport.** One JSON-RPC message per POST, answered with JSON. There are no sessions, streams or server requests: GET (the site), DELETE and any other method answer 405. The site's write boundary refuses another `Origin` with 403, as the specification requires, and anything but `application/json`.
- **Who may call.**
  - A passphrase deployment needs `Authorization: Bearer <token>` matching `mcpTokenSecret`, compared in constant time. An identity deployment needs an identified request.
  - Anything else is 401 with `WWW-Authenticate: Bearer`, before the message is read. A token secret the platform does not hold refuses every caller and is logged.
- **Both protocol eras, statelessly.**
  - **2026-07-28 requests** carry `io.modelcontextprotocol/protocolVersion` and `clientCapabilities` in `params._meta`, and the `MCP-Protocol-Version`, `Mcp-Method` and, for a call, `Mcp-Name` headers. Headers that disagree with the body or are missing are 400 with -32020. Missing capabilities are 400 with -32602. A version this server lacks is 400 with -32022 and the supported list, and a method it lacks is 404 with -32601.
  - **2026-07-28 methods** are `server/discover`, `tools/list` and `tools/call`. Every result has `resultType: "complete"` and the server info in `_meta`. Discovery and the tool list are cacheable for five minutes, privately, because the list depends on the caller.
  - **2025-11-25, 2025-06-18 and 2025-03-26 clients** open with `initialize`, which echoes a supported version or offers 2025-11-25, and may then send `ping`, `tools/list` and `tools/call`.
  - Notifications and client replies are 202.
- **Tools.** An unknown tool is -32602. Arguments that are not an object are a protocol error. Anything the model can correct, such as a bad link, a long note or an unknown submission, is a result with `isError: true`.

| Tool | Takes | Returns |
| --- | --- | --- |
| `submit_item` | `url`, `note?` | `url` (kept form), `created`, `status`, `page`. As the form: proposed and remembered, or the existing entry |
| `list_submissions` | `limit?` (1 to 50, 20) | The newest, each with `url`, `title`, `status`, `submittedAt`, `submitter`, `importance`, `reason`, `entryUrl`, `page`. An identified caller gets only their own |
| `get_submission` | `url` | The same, plus the `rubric` with each score and reason, and `minImportance` |
| `force_publish` | `url` | Listed only for an identified caller. The engine's `promote`, then the same summary |

`reason` is the card's reason code: a rubric dimension, `nothing`, `failed`, `passed` or `promoted`.

## Entries

| Field | Value |
| --- | --- |
| `key`, `url` | The kept link |
| `title` | The kept link. The reader site shows the document's headline instead once there is one. |
| `publishedAt` | None |
| `tags` | None |
| `facts` | `note`, and `submitter` (the platform's identity, or null). Only the name is ever shown. |
| `origin` | The link's host name, with the generic icon |
| `figure` | None |

## Reading

1. **The piece.**
   - **An X post** is read through FxTwitter's public API (`api.fxtwitter.com/2/conversation/<id>`, 15 seconds, 4 MiB, no redirects), as the predecessor's `x.ts` did. The text is the quoted or reposted original, the post, the author's thread around it (at most 15 posts, 7 before it), and the three most liked replies by others. Posts are cut to 2,000 characters, thread posts to 250, replies to 400. The title is `@handle: ` and the first line of the main post. The pages the posts link to are not read.
   - **Any other page** is read by the engine's shared `readLinkedPage` with `read.pageTimeoutMs` and `read.pageBytes` (see [Linked pages](../../docs/contracts.md#linked-pages)): HTML, XHTML, plain text, Markdown and complete PDFs up to 5 MiB when a converter is available. The text of its `<article>` is used, or else its `<main>` or `<body>` (the kernel's `pageText`), or for an application shell the article or main landmark of its `noscript` block, cut to `read.evidenceChars`, with the page's `<title>`. Verified GitHub PDF viewers supply the raw file’s text while keeping the viewer link. The attempt is logged as one `linked_page.read` line before the model call, with `fallback` `none`, `note` or `nothing`.
   - **Excerpt.** Oversized text can supply the start of the page. The log has `truncated: true` when the body exceeded the cap, and the evidence includes that flag when the prefix was usable.
   - **Unreadable.** A page that cannot be read (a blocked or private address, a timeout, a challenge, CAPTCHA, sign-in or paywall wall even on a 200, any status outside 2xx, another type, a shell or no text, a post that is gone) falls back to the note; a wall never leaves anything of its own.
2. **Nothing to read.** With neither a piece nor a note, the outcome is `nothing` (`nothing_to_read`), with no model call.
3. **One `deep` call** writes:
   - the headline (null when the title is already in the deployment's language);
   - the summary;
   - the points, each with an optional implication: the AI's own inference from the point, under the definition Hacker News shares (`insightInstructions` from `@tracker/editorial`);
   - the rubric, each of `fit`, `impact`, `substance` and `evidence` with a score from 0 to 3 and one short sentence in the deployment's language saying why.

   The job is the shared `BRIEF` from `@tracker/editorial`: what changed, was found or is new, and what it means for an engineer who uses AI coding tools every day, leaving out background, the author's or vendor's framing, implementation detail that changes nothing the reader does, and all but the one or two items of an optional or exhaustive list that matter, while every step or flag the reader must take is kept. Importance sets the count, as a cap the prompt states and the program does not enforce: two or three points for a minor piece or a narrow finding, three or four for a typical one, and five or six, never more, only for a major release or a study with several significant findings. A step the piece says readers must take to stay safe or keep something working (not advice, a principle or a recommended practice, which counts like any other point), such as rotating a key or upgrading past a flawed version, is always its own point, opening with the step, and does not count toward that number; a required step never goes in a second sentence, which cleaning drops first when a point runs long. The points hold the claims, findings, techniques and numbers a reader most needs, one point each, with the details and numbers of one finding or change, several changes to one feature, or several results of one measurement kept in one point. A point is kept only when leaving it out would cost the reader something they need to know, so background, asides, illustrative examples, minor details and a long piece's lesser benchmarks are left out. Each point is one short sentence holding one fact, never two joined by a semicolon, with a second sentence only for a caveat or warning it rests on, or to say in a few words what an unfamiliar tool or term is. No point restates the summary, but the details behind its news belong in the points. Importance decides what is kept and which point opens, not the order of the rest: the points open with the most consequential thing the summary leaves out, keep points on one subject together with the main one first, and end with the least important kept point. The document keeps every point the model gives. The schema refuses more than `POINTS_BUDGET` (24) points, a technical budget against a runaway answer, not an editorial count; a card that a platform cannot carry is shortened by the output, not here. The summary is one sentence, with a second only for a fact the reader needs, such as that the page could not be read or was read only in part (required when the text is null or truncated), and its first sentence stands alone in lists, so it leads with the piece's most consequential claim or result and something the headline does not say, attributing an argument to its author. What the piece only asserts, as against what it shows, is reported as its claim. Every prose field is written in the deployment's language, named by `outputLanguage` from `@tracker/editorial`, even when the piece is in another language. The schema caps every length. The prompt asks each prose field for a length from `BRIEF_LENGTHS` in `@tracker/editorial` and names its character limit (`PROSE_LIMITS` in `src/prompt.ts`) beside it with `hardLimit`, so the model writes within what cleaning keeps instead of losing a required step to the cut; the schema allows twice those limits, because a provider that decodes against the schema closes a string at its `maxLength` mid-word. Lengths are counted in code points, as zod counts them. Cleaning then holds the field to its length by dropping whole trailing sentences, a last-resort guard the prompt's condensing rules are meant never to reach, never splitting a code span, so a field that runs long never ends mid-clause. When even the first sentence is too long, a complete one is kept whole, and a fragment with no end of its own (one a length bound cut off) is cut at its last space or clause mark and ends with `…`. The prompt is the predecessor's submission gate and its deep analysis of a submission, in one call, with the shared rubric and reader profile from `@tracker/editorial`.
4. **The document** is always written, whatever the scores, so a submission the rule declines still has one to publish if someone promotes it:
   - **Headline:** the model's, else the page's title, else the link's host and path.
   - **Body:** the summary and one `points` block.
   - **Links and attribution:** `links.source` is the kept link, and `attribution` is the submitter's name when there is one.

**Cleaning.** All model text goes through the kernel's `cleanModelText`. A point that cleans to nothing is dropped. A summary, every point, or any of the four reasons cleaning to nothing is a model slip: the reading fails with the retryable `invalid_response`.

**Hashes.** The `inputHash` is the SHA-256 of the user prompt, which holds all of the evidence. The user prompt is also pinned as a blob, and that blob is the `evidenceRef`. A golden test pins the prompt hash.

**The original.** `original` reads that blob back for a digest: the page's title and text, and the submitter's note as the one comment.

Model errors, including `ai_paused`, pass through, and the engine puts the reading back.

## Deciding

`decide` is pure. It derives the importance from the scores with `@tracker/editorial` and applies the predecessor's gate. The rule is `submissions.gate`, versioned by `minImportance`; its revision is 2 since `fit` 1 derives importance 1, which declines such a submission at any `minImportance` above 1.

| Outcome | When | Reasons |
| --- | --- | --- |
| `discard` | `fit` is 0 (unrelated) | `importance.<n>`, `gate.unrelated`, `weakest.<dimension>` |
| `discard` | The importance is below `minImportance` | `importance.<n>`, `gate.below_floor`, `weakest.<dimension>` |
| `notify` | Otherwise | `importance.<n>`, `gate.passed` |

- **Tier.** Importance 4 or 5 gives tier 3, 3 gives tier 2, and anything lower gives tier 1, as the predecessor mapped it.
- **Weakest dimension.** `weakest.<dimension>` names the lowest score, the earlier dimension (`fit`, `impact`, `substance`, `evidence`) on a tie. The review card explains a declined submission by it.

## Presentation

- **Origin and figure:** the link's host name with the generic tile, and no figure.
- **Filter label** (`title`): 投稿, 投稿, Submissions.
- **Why it was selected** (`explain`): the editorial score, then each dimension with its score and the reading's reason, from `src/labels.ts`.

| Row | ja | zh-CN | en |
| --- | --- | --- | --- |
| Editorial score | 内容の評価 | 内容评分 | Editorial score |
| Score value | `{importance} / 5` | `{importance} / 5` | `{importance} / 5` |
| `fit` | テーマとの関連 | 主题相关度 | Topic fit |
| `impact` | 開発への影響 | 对开发的影响 | Impact on development |
| `substance` | 内容の濃さ | 内容深度 | Substance |
| `evidence` | 根拠の確かさ | 依据可靠性 | Evidence |
| Dimension value | `{score} / 3・{why}` | `{score} / 3 · {why}` | `{score} / 3 · {why}` |

The editorial score row also carries `meter: { value: importance, max: 5 }`, which the entry page draws as five segments; the value above stays its text.

## The page

The source mounts its index page at `/s/submissions/`, listed in the site navigation as 投稿, 投稿 or Submit (`src/pages/submit.ts`). It is built from `@tracker/ui` (`edgeTitle`, `textField`, `textArea`, `postForm`, `dotList`, `statusCard`, `scoreRow`, `scoreBand`) and matches the design's 07 投稿.

- **The form.** URL, an optional note (at most 4,000 characters), and the passphrase only on a passphrase deployment, with the button 「AI に確認を依頼」. It posts to `submit`. On an identity deployment a reader the platform did not identify sees no form. An error the action sent back shows on its field, with the URL that was typed; `unavailable` shows above the form.
- **The criteria** (「掲載の基準」): three lines.
- **The recent submissions** (「最近の投稿」), the ten newest. Each row shows:
  - the title: the reading's headline, linked to the entry page once it is listed, else the link's host and path;
  - the submitter's name, only when the entry has one;
  - the time it was submitted, relative;
  - the status label: 審査待ち while queued, 審査中 while being read, 掲載 once listed, 見送り otherwise. The pending card distinguishes waiting from a reading in progress.

  A submission the reader was sent back to by an action comes first even when it is older and is highlighted; its card starts closed. While the page is visible and has a pending row, it checks for a state change every five seconds for two minutes, then every 30 seconds; hidden tabs pause, session expiry stops checks and transient errors back off. The update replaces only that row's title and card, preserving the form and an open disclosure. Without the script, reload to see changes.
- **The review card.**
  - **Opening.** On a mouse, the card shows while the pointer is over the label or card; clicking does not pin it open. Keyboard focus also shows it. Escape dismisses it until the pointer or focus returns. On touch, tapping the label toggles it. Without the script, the label still toggles it.
  - **Placement.** The card opens below the label when it fits, or above when there is more room there. A tall card scrolls within the visible area and hides while its label is off-screen. Its arrow points to the label and changes sides with the card; without the script it stays below.
  - **Disclosure.** The label is the summary of an empty `<details>`, and the card sits beside it. A browser keeps a closed disclosure's own content hidden whatever the page's styles say, so the card cannot live inside it.
  - **Contents.**
    - Declined: 見送りの理由, a one-line reason (the weakest dimension, or a page that could not be read, or a review that could not complete), the four rubric rows (label, three-segment bar, score, reason), and the importance band with 掲載の目安は {min} 以上.
    - With an identity: also the full-width button 「やはり配信したい」, which posts to `force`.
    - Published: 掲載の理由, with the same rows and no button. It says whether the submission met the bar or was sent anyway.
    - Waiting or in progress: the current review state.
- **Motion** (from 06 モーション設計):
  - The card appears 150 ms after the pointer reaches the label and rises 6 px over 160 ms. It appears at once on keyboard focus or a tap.
  - Fields colour their border on focus over 120 ms. The buttons shrink to 98% while pressed (80 ms).
  - Under `prefers-reduced-motion` nothing moves: the card simply shows.
- **Caching and layout.** The site caches the page like its other pages, and serves it `private, no-store` when the request is identified. It is one column from 720 px down, where the card spans the list.

| Text | ja | zh-CN | en |
| --- | --- | --- | --- |
| Navigation, page title | 投稿 | 投稿 | Submit |
| Heading | 気になる記事を投稿する | 投稿你感兴趣的文章 | Submit an article worth reading |
| URL | URL | 链接 | URL |
| Note | 補足（任意） | 补充说明（选填） | Note (optional) |
| Note placeholder | 読んでほしい理由や、本文の抜粋があれば書いてください | 写下推荐理由，或摘录一段正文 | Why it's worth reading, or an excerpt from it |
| Passphrase | 合言葉 | 投稿口令 | Passphrase |
| Button | AI に確認を依頼 | 交给 AI 审核 | Ask AI to review |
| Criteria | 掲載の基準 | 收录标准 | What gets published |
| Criterion 1 | AI を使った開発に役立つ、一次情報であること | 对用 AI 做开发有帮助的一手信息 | First-hand information that helps with AI-assisted development |
| Criterion 2 | 根拠のある技術的な内容であること | 有依据的技术内容 | Technical content backed by evidence |
| Criterion 3 | 個人的な愚痴や、裏づけのない意見は見送ります | 个人吐槽和缺乏依据的观点不予收录 | Personal rants and unsupported opinions are declined |
| Recent | 最近の投稿 | 最近投稿 | Recent submissions |
| Status | 審査中 / 掲載 / 見送り | 审核中 / 已收录 / 未收录 | In review / Published / Declined |
| Card titles | 見送りの理由 / 掲載の理由 | 未收录的原因 / 收录的原因 | Why it was declined / Why it was published |
| Not judged yet | まだ審査していません。 | 尚未审核。 | Not reviewed yet. |
| `weakest.fit` | AI 開発との関連が薄いと判断しました。 | 判断与 AI 开发关系不大。 | Judged to have little to do with AI development. |
| `weakest.impact` | 開発への影響が小さいと判断しました。 | 判断对开发的影响较小。 | Judged to change little for development work. |
| `weakest.substance` | 内容が薄いと判断しました。 | 判断内容不够充实。 | Judged to have little substance. |
| `weakest.evidence` | 根拠が乏しいと判断しました。 | 判断依据不足。 | Judged to be thinly supported. |
| Nothing to read | ページを読み取れませんでした。 | 无法读取页面内容。 | The page could not be read. |
| Read failed | 審査を完了できませんでした。 | 未能完成审核。 | The review could not be completed. |
| Met the bar | 掲載の目安を満たしました。 | 达到了收录标准。 | It met the bar for publishing. |
| Sent anyway | 目安には届きませんでしたが、配信しました。 | 未达到收录标准，但已决定推送。 | Below the bar, but sent anyway. |
| Importance | 重要度 `{importance} / 5` | 重要度 `{importance} / 5` | Importance `{importance} / 5` |
| Bar | 掲載の目安は {min} 以上 | 收录门槛：{min} 及以上 | Published from {min} |
| Override | やはり配信したい | 还是要推送 | Send it anyway |
| `?error=url` | 公開されているページの URL を入力してください | 请输入可公开访问的网页链接 | Enter the URL of a public page |
| `?error=passphrase` | 合言葉が違います | 投稿口令不正确 | Wrong passphrase |
| `?error=unavailable` | いまは投稿を受け付けていません | 暂时无法投稿 | Submissions are closed for now |

### The MCP panel

When the endpoint is mounted, the page shows 「MCP から投稿する」 beside the form:

- **The snippet.** The configuration for this site: `mcpServers["ai-news-tracker"].url` is `<origin>/s/submissions/mcp` on the origin the page was requested on. On a passphrase deployment it also has `headers.Authorization` with `Bearer <token>` as a placeholder, because the token is not shown.
- **Copying.** 「設定をコピー」 copies the snippet. It needs the site script, which shows it; without the script it stays hidden and the snippet can still be selected.
- **The tools.** The tools the reader can call, with `force_publish` only for an identified reader.
- **Layout and motion.** The panel runs to the right edge of the window like the timeline's board, slides in from the right 80 ms after the gold heading slides in from the left (480 ms each), and becomes a card from 720 px down. The copy button shrinks while pressed and reads 「コピーしました」 for two seconds.

| Text | ja | zh-CN | en |
| --- | --- | --- | --- |
| Title | MCP から投稿する | 通过 MCP 投稿 | Submit over MCP |
| Line | エディタやエージェントから、会話の流れのまま投稿できます。 | 在编辑器或智能体里，不用离开对话就能投稿。 | Submit from your editor or agent without leaving the conversation. |
| Copy | 設定をコピー | 复制配置 | Copy config |
| Copied | コピーしました | 已复制 | Copied |
| Tools | 使えるツール | 可用的工具 | Tools you can use |
| `submit_item` | 記事を投稿する | 投稿文章 | Submit an article |
| `list_submissions` | 自分の投稿を確認する | 查看自己的投稿 | Check your submissions |
| `get_submission` | 審査の結果を見る | 查看审核结果 | See how one was judged |
| `force_publish` | 見送られた投稿を配信する | 推送未收录的投稿 | Send a declined submission |

## State

| Partition | Key | Value | Bound |
| --- | --- | --- | --- |
| `recent` | The time counted down from far in the future, then the entry id's first 16 characters, so key order is newest first | The kept link and the time it was submitted | `recentLimit` rows. Each new submission removes the rows past it. |

A link submitted again is not remembered again.

## Fixtures

- `fixtures/page.html.txt` is a blog-style page written for these tests, with a header, navigation, an article and a footer. The `.txt` extension keeps the formatter away from it.
- `fixtures/x-conversation.json` is FxTwitter's conversation answer in the shape recorded on 2026-12-01, with every account, id and text replaced: a post that quotes another, a three-post thread by its author, and replies (one of them by the author, one a tombstone).

## Offline

`src/offline.ts` holds this source's stand-ins for end-to-end tests and local runs without a network: `offlineSubmission(prompt, locale)`. A model answer is written in the given locale, says it is an offline reading, and fits this source's response schema (its test checks every locale); a prompt that is not this source's gets `null`. A deployment combines them into one model with `answeringLlm` from `@tracker/engine/testing`.
