# @tracker/deployment-personal

The owner's personal deployment: Simplified Chinese, on Cloudflare, with the changelog and Hacker News sources. It runs beside the predecessor ([fang2hou/ai-news-tracker](https://github.com/fang2hou/ai-news-tracker)) and shares no Worker, database, bucket, queue or cron with it.

| File | Holds |
| --- | --- |
| `src/composition.ts` | The deployment: locale, site origin, model targets, watch list, thresholds, outputs and the routes. The Worker, the offline test and the local run all use it; only the model, the platform and the secrets differ. |
| `src/worker.ts` | The Worker module: `cloudflare(composition(), { site: createSite })`. Typechecked against the official Workers types (`tsconfig.worker.json`). |
| `wrangler.jsonc` | The `dev` environment: the Worker, its cron, the D1 database, the R2 bucket and three queues. |
| `src/offline.ts`, `fixtures/` | The composition with saved pages, saved GitHub answers, a scripted Hacker News (official and search APIs, story pages and comments), an offline model and made-up secrets. |
| `src/e2e.test.ts` | The whole path on the memory platform: a new release through a dry-run send, an unchanged page, an edited release, and a failing page with its maintainer notices; a Hacker News story that qualifies, is read with its discussion, is listed, shows its heat line on the trend page and is sent once as a dry run; and a burst of Hacker News stories that does not delay a release on the changelog route. |
| `src/site-pin.test.ts` | Pins the changelog-only site byte for byte, from the composition with the changelog source and its route alone. |
| `src/wrangler.test.ts` | Holds `wrangler.jsonc` to the entry points' queue-name rule and to names that differ from the predecessor's. |
| `src/serve.ts` | `mise run serve`: the reader site, locally and offline, with `public/` served as the Worker would. `LOCALE=ja` (the default), `zh-CN` or `en` picks the language of the demo content. `SEED=offline` serves what the pipeline made of the saved fixtures instead. |
| `src/demo.ts`, `src/demo.test.ts` | The demo content for `mise run serve`, written straight into the memory stores in the chosen locale. It holds the design's strings, a hero, the watched-tools panel, rows with a pulse, a figure and neither, a second page, the trend board, and deliveries that were sent, are waiting or were skipped below the route's floor. The test renders every page from it in all three locales. |
| `public/` | The Worker's static assets (`assets.directory` in `wrangler.jsonc`): a file at `public/<path>` is served at `/<path>`, before the Worker runs. `public/_headers` gives them the security headers and their caching; it is not served. `mise run serve` serves the same files with the same headers (`src/static.ts`). |
| `public/assets/icons/` | Each source's own public mark, named by `ICONS` in the composition as `/assets/icons/<file>`: Claude Code `claude.svg`, ChatGPT & Codex `openai.png`, Antigravity `ag-apple-touch-icon.png`, oh-my-pi `ohmypi.png`, Orca `orca-crop.png`, pi `pi.png`, Hacker News `ycombinator.svg`. |
| `public/assets/app/` | The app icon, from the design's `app-icon.png`: 180 pixels square (the touch icon and the header's mark) and 64 (the favicon). |
| `public/assets/fonts/` | Outfit (variable, Latin and Latin Extended) and M PLUS 1p (the Japanese subsets, weights 400, 500, 700 and 800), as WOFF2 files split by unicode range, from [Fontsource](https://fontsource.org) 5.3.0 (`@fontsource-variable/outfit`, `@fontsource/m-plus-1p`), which builds them from [Google Fonts](https://github.com/google/fonts). Both are under the SIL Open Font License 1.1; each family's `OFL.txt` holds its license and copyright. `@tracker/ui` names the files in its `@font-face` rules; only a Japanese site names M PLUS 1p. |
| `src/static.test.ts` | Checks that every icon, app icon and font file the pages name exists, that each asset gets the security headers from exactly one `_headers` rule, and that the local run serves nothing outside `public/`. |

## What it carries from the predecessor

These values come from the predecessor's `tools/local/seed.ts` and the configuration defaults it relies on (`packages/contracts/src/config.ts`):

| Setting | Value | Predecessor |
| --- | --- | --- |
| Pages | Claude Code (`code.claude.com/docs/en/changelog`, fetched as `.md`); ChatGPT & Codex (`learn.chatgpt.com/docs/changelog`, `openai` parser); Antigravity (`antigravity.google/docs/changelog`, fetched as `.md`, surfaces Antigravity App and Antigravity CLI) | `web_watchlist` |
| Repositories | `can1357/oh-my-pi`, `stablyai/orca`, `earendil-works/pi`: GitHub Releases, falling back to tags and the changelog file | `watchlist`, strategy `release_first` |
| Poll interval | 30 minutes, for pages and repositories alike | Pages every 30 minutes, repositories every 10 |
| Freshness | 168 hours | `delivery.expiry_hours.changelog` |
| Revision threshold | 200 characters | `changelog.min_revision_diff_chars` |
| Route | Tier 1 and up, 10 minutes apart, quiet 23:00–07:00 Asia/Tokyo, expires after 168 hours, **dry run** | `min_tier: 1`, `delivery.min_interval_minutes`, `delivery.quiet_hours`, `expiry_hours.changelog` |
| Hacker News | Every 5 minutes, the top 30, every scoring, gate, relevance, refresh and push threshold at its default (the predecessor's). The search API, `followLimit` and the product-release scan floors are this source's own: see `packages/source-hn/README.md`. | The `hn-top` source (`poll_interval_sec: 300`, `top_n`), `hn.*` and `push.*` defaults. `track_limit` has no equivalent: the rotation it sized is gone. |
| Hacker News route | Tier 1 and up, 10 minutes apart, quiet 23:00–07:00 Asia/Tokyo, expires after 6 hours, **dry run** | `min_tier: 1`, `delivery.min_interval_minutes`, `delivery.quiet_hours`, `expiry_hours.hn` |
| Models, both roles | `commandcode` `deepseek/deepseek-v4.1-flash`, then `commandcode-anthropic` `claude-haiku-5-5` | The `commandcode` seed profile |

The owner still has to decide three things:

- The repository labels. They default to the repository names (`oh-my-pi`, `orca`, `pi`), which appear in titles.
- The poll interval. Pages and repositories share one interval here.
- The model settings. The predecessor's `effort` and `max_output_tokens` have no field in the new model targets. Its other seed profiles (`hyper`, `openrouter`, `bedrock`) are not carried over, and there is no `bedrock` provider.

## First deployment runbook

This runbook is written for an agent working from a fresh clone, with no other context. Follow the steps in order, and after each command compare the result with **Success looks like**. If they differ, stop and report (see [Reporting a failure](#reporting-a-failure)).

**☁ OWNER CONFIRMS** marks a step that creates, changes or deletes something in the Cloudflare account. Before running it, show the owner the exact command and wait for a yes. Every other step is local or read-only.

The route stays in dry run for this whole runbook: nothing is ever posted to a news channel. Taking the route out of dry run is a separate decision for the owner, described in [Taking the route out of dry run](#taking-the-route-out-of-dry-run).

Run every command from `deployments/personal` unless the step says otherwise. Wrangler is pinned in this package, so always call it as `pnpm exec wrangler`, never as a global `wrangler` or `npx wrangler`.

### 0. What the owner provides

Ask the owner for these before step 1:

- **The Cloudflare account.** It must be the account on the **Workers Paid** plan whose `workers.dev` subdomain is `fang2hou`. The free plan does not fit this deployment: it allows 10 ms of CPU per cron run or request, 50 subrequests and 50 D1 queries per invocation, and 5 cron triggers per account. Parsing the ChatGPT page and a model read need more.
- **Two Discord channels, each with a webhook.** One is the maintainer channel, which receives incident notices: these are real posts, not dry runs. The other is the news channel, a test channel for now: a dry-run route never posts to it. Neither may be one of the predecessor's channels.
- **The values of the four secrets** below. The owner types or pastes each value in step 8. The agent never sees a value, and never writes one into a file, a command line, an environment file, shell history or a log.

  | Secret | What it is |
  | --- | --- |
  | `COMMAND_CODE_API_KEY` | The Command Code API key. Both model targets use it. Without it, every read fails with `secret_missing`. |
  | `GITHUB_TOKEN` | A GitHub token with public read access only. A fine-grained token with no permissions is enough. Without it, every repository fails the poll with `secret_missing`. |
  | `DISCORD_MAINTAINER_WEBHOOK` | The maintainer channel's webhook URL. |
  | `DISCORD_NEWS_WEBHOOK` | The news (test) channel's webhook URL. The dry-run route never reads it. It is set now so that the later switch needs no new secret. |

### 1. Check the toolchain and the repository (local)

From the repository root:

```sh
git switch main && git pull
mise install
pnpm install --frozen-lockfile
mise run check
mise run test
```

**Success looks like:**
- `mise install` ends without errors.
- `node --version` prints `v26.x`, and `pnpm --version` prints `12.x`.
- `pnpm install` reports no changes to the lockfile.
- `mise run check` ends with `Finished` and no `ERROR`.
- `mise run test` prints `Tests passed in N of N packages`.

Optionally, `mise run serve` serves the reader site offline at <http://127.0.0.1:8787/>. Stop it with Ctrl-C.

### 2. Authenticate Wrangler (local, then read-only)

```sh
cd deployments/personal
pnpm exec wrangler --version
pnpm exec wrangler login
pnpm exec wrangler whoami
```

**Success looks like:**
- `--version` prints `4.164.0`.
- `login` opens a browser, where the owner approves access.
- `whoami` prints the owner's email and lists the account.

Show the account name and id to the owner, and continue only once they confirm it is the right one. If `whoami` lists several accounts, run `export CLOUDFLARE_ACCOUNT_ID=<the confirmed account id>` in this shell before every later step. The id is not a secret, but do not commit it.

### 3. ☁ OWNER CONFIRMS: create the D1 database

```sh
pnpm exec wrangler d1 create ai-news-tracker-next-dev
```

**Success looks like:** a "Successfully created DB" message, followed by a configuration snippet that holds a `database_id` (a UUID).

The pinned Wrangler then asks "Would you like Wrangler to add it on your behalf?", even without `--update-config`. Answer `n`: the id goes into `wrangler.jsonc` by hand, below.

Before committing, run `git config user.email`. If it is not the personal address this repository's commits use (the author of the latest commit on `main`, `git log -1 --format=%ae main`), stop and ask the owner: AGENTS.md forbids committing under any other identity.

The id goes into `wrangler.jsonc`, at `env.dev.d1_databases[0].database_id`. Replace the value that starts with `PLACEHOLDER-` with it, and change nothing else (do not use `--update-config`). Then commit the change through a pull request:

```sh
git switch -c chore/personal-dev-database-id
git add deployments/personal/wrangler.jsonc
git commit -m "chore(deployment-personal): set the dev database id"
git push -u origin HEAD
gh pr create --fill
```

Wait for the CI check to pass. Merge only with the owner's agreement, using `gh pr merge --squash --author-email "$(git config user.email)"`. Then run `git switch main && git pull`. Every later step runs on that `main`.

You do not create the tables. The Worker creates them on its first invocation (see the platform README).

### 4. ☁ OWNER CONFIRMS: create the R2 bucket

```sh
pnpm exec wrangler r2 bucket create ai-news-tracker-next-blobs-dev
```

**Success looks like:** a message that the bucket `ai-news-tracker-next-blobs-dev` was created.

Wrangler then asks "Would you like Wrangler to add it on your behalf?". Answer `n`: `wrangler.jsonc` already names the bucket.

### 5. ☁ OWNER CONFIRMS: create the three queues

```sh
pnpm exec wrangler queues create ai-news-tracker-next-poll-dev
pnpm exec wrangler queues create ai-news-tracker-next-read-dev
pnpm exec wrangler queues create ai-news-tracker-next-deliver-dev
```

**Success looks like:** a "Created queue" message for each one. `pnpm exec wrangler queues list` then shows all three. `queues create` asks nothing.

No dead letter queue is configured. A message that fails three times is dropped, and the next tick finds that work again in the database.

### 6. Bundle without deploying (local)

```sh
pnpm exec wrangler deploy --env dev --dry-run --outdir dist
rm -rf dist
```

**Success looks like:**
- `Total Upload` is around 2 MiB, or 0.4 MiB gzipped.
- The binding table lists `POLL_QUEUE`, `READ_QUEUE`, `DELIVER_QUEUE`, `DB`, `BLOBS`, `PAUSE_AI` and `PAUSE_NOTIFICATIONS`.
- The command ends with `--dry-run: exiting now.`

### 7. ☁ OWNER CONFIRMS: deploy

```sh
pnpm exec wrangler deploy --env dev
```

**Success looks like:**
- The output lists the same bindings as step 6.
- It prints the URL `https://ai-news-tracker-next-dev.fang2hou.workers.dev`.
- It shows the schedule `* * * * *`, the three queue consumers, and a version id. Step 8 creates newer versions, so the version to record comes at the end of step 8.

If the URL's subdomain is not `fang2hou`, stop and report. The site's canonical links come from `SITE_ORIGIN` in `src/composition.ts`, and changing it is the owner's decision.

Always pass `--env dev`. The top level has no bindings.

Go on to step 8 straight away. Until the secrets exist, reads and GitHub fail with `secret_missing`, and incidents may open on the status page. They clear on their own once the secrets are set.

### 8. ☁ OWNER CONFIRMS: set the secrets

**The owner runs these five commands in their own interactive terminal**, from `deployments/personal` after `wrangler login` (step 2). The agent does not run them: an agent's shell is not interactive, and Wrangler might read an empty or wrong value from it without complaint. Wrangler asks for each value with hidden input, so no value ever reaches a command line, a file, shell history or a log.

```sh
pnpm exec wrangler secret put COMMAND_CODE_API_KEY --env dev
pnpm exec wrangler secret put GITHUB_TOKEN --env dev
pnpm exec wrangler secret put DISCORD_MAINTAINER_WEBHOOK --env dev
pnpm exec wrangler secret put DISCORD_NEWS_WEBHOOK --env dev
pnpm exec wrangler secret list --env dev
```

**Success looks like:** each `put` reports success, and `secret list` shows the four names, without their values. The names do not prove the values are right. The real check is in step 10: no `secret_missing` in the capture started below, and readings made by the Command Code models.

The Worker exists since step 7, so Wrangler does not offer to create a placeholder. Each `secret put` creates a new Worker version. Record the version that is now live: the latest one shown by

```sh
pnpm exec wrangler deployments list --env dev
```

Now start a log capture in a second terminal and leave it running through steps 9 and 10. It starts after the secrets, so it holds none of the `secret_missing` failures from before step 8. The Worker redacts secret values, but still check the capture before pasting any of it anywhere. It is written outside the repository:

```sh
cd deployments/personal
pnpm exec wrangler tail --env dev --format json > ../../../tail-personal-dev.jsonl
```

### 9. Verify the deployment

A new cron trigger can take ten to fifteen minutes to start firing; on the first deployment it took about nine. No `scheduled` event in the first minutes is normal. Give it fifteen minutes, then check every item below. All of them are read-only. In the commands, `TAIL=../../../tail-personal-dev.jsonl` and `SITE=https://ai-news-tracker-next-dev.fang2hou.workers.dev`.

The capture is `wrangler tail --format json` output: one indented JSON object per invocation, with `outcome`, `logs` (each with a `message` array whose first item is the Worker's log line, itself a JSON string), and an `event` that holds `cron` for a scheduled run, `queue` and `batchSize` for a queue batch, or `request` for a fetch. The `jq` commands read these objects; the `grep` commands search the raw text, where a log line's quotes appear escaped (`\"`). The `jq` commands need `jq` on the path (`jq --version`; `brew install jq` if it is missing). If `jq` reports a parse error at the end of the file, the last event was still being written: run it again. If a count looks wrong, read the capture directly before reporting.

1. **The scheduled run.** Scheduled events arrive about once a minute. This counts one per invocation:

   ```sh
   jq -n '[inputs | select(.event.cron? == "* * * * *")] | length' $TAIL
   ```

   The migrations ran: this lists every migration id (`0001_engine_store` and the later ones).

   ```sh
   pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command "SELECT id, datetime(applied_at / 1000, 'unixepoch') FROM tracker_migrations"
   ```

   Each isolate logs `worker.ready` once. The capture started after the deploy, so it may have missed the first one, which carried the applied ids. Later isolates log `"applied":[]`. There is no `worker.migrate_failed` and no `worker.build_failed`:

   ```sh
   grep -o '\\"event\\":\\"worker\.[a-z_.]*\\"' $TAIL | sort | uniq -c
   ```

2. **A queue job.** Events from the queues `ai-news-tracker-next-poll-dev` and `ai-news-tracker-next-read-dev` appear. The first poll logs `changelog.polled` and `engine.entry.proposed`, and there is no `worker.queue.unknown`:

   ```sh
   grep -o '\\"event\\":\\"\(changelog\|engine\)\.[a-z_.]*\\"' $TAIL | sort | uniq -c
   ```

3. **The site pages.** Each of these prints `200`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' $SITE/
   curl -s -o /dev/null -w '%{http_code}\n' $SITE/status
   curl -s -o /dev/null -w '%{http_code}\n' "$SITE$(curl -s $SITE/ | grep -o '/e/[0-9a-f]\{64\}' | head -1)"
   ```

   After the first reads, the timeline lists the newest release of each page and repository: about seven entries. Their Chinese summaries come from the model.

4. **A dry-run delivery row.**

   ```sh
   pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command \
     "SELECT e.title, d.route, d.state, d.dry_run, d.tier, datetime(d.updated_at / 1000, 'unixepoch') AS at_utc FROM deliveries d JOIN entries e ON e.id = d.entry_id ORDER BY d.updated_at DESC LIMIT 20"
   ```

   Each fresh release has exactly one row, with route `changelog>news`, `dry_run` 1, and state `pending` or `sent`. Sends are 10 minutes apart, so five rows take about 50 minutes to all reach `sent`. Between 23:00 and 07:00 Tokyo time (14:00–22:00 UTC) the rows stay `pending` until 07:00. Nothing appears in the news channel.

5. **The status page.** `curl -s $SITE/status | grep -c 所有来源运行正常` prints `1` once every source is healthy. If it prints `0`, the page lists each failing source with its stage and error code. Report it, together with:

   ```sh
   pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command "SELECT * FROM incidents"
   ```

### 10. Checks that only a real deployment can settle

These behaviors could not be verified offline. Record the result of each check in the report. `d1 execute … --command` stands for `pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command`.

| Behavior | Check | Expected |
| --- | --- | --- |
| D1 supports `STRICT`, `RETURNING`, upserts with `WHERE`, and partial indexes | The first `worker.ready` lists the applied migrations. `d1 execute … --command "SELECT id FROM tracker_migrations"` | Every migration id, and no `worker.migrate_failed` |
| `claimNextDelivery` reads `UPDATE … RETURNING` rows from a batch | The dry-run rows in step 9.4 | They reach `sent`. Rows stuck in `pending` after `not_before`, outside quiet hours, mean the claim fails. |
| Integers stay integers | `d1 execute … --command "SELECT typeof(published_at), typeof(listed_at), typeof(first_seen_at) FROM entries LIMIT 3"` | `integer` (or `null` for an undated release) |
| The planner uses the partial indexes | `d1 execute … --command "EXPLAIN QUERY PLAN SELECT id FROM deliveries WHERE route = 'changelog>news' AND state = 'pending' ORDER BY tier DESC, created_at, id LIMIT 1"`, and the same for `SELECT id FROM entries WHERE source = 'changelog' AND wake_at IS NOT NULL AND wake_at <= 0 ORDER BY wake_at, id LIMIT 10` | `USING INDEX deliveries_route_pending`, then `USING INDEX entries_due` |
| D1 queries per invocation | `grep -ci 'too many\|D1_ERROR' $TAIL` | `0` |
| Keys containing NUL survive D1's binding | No current source writes such a key, so nothing can exercise it yet | Record it as open |
| Secrets are found by name (`Object.hasOwn(env, name)`) | `grep -c secret_missing $TAIL` (the capture starts after step 8), and `d1 execute … --command "SELECT model FROM readings LIMIT 5"` | `0`, and models named `commandcode/…` or `commandcode-anthropic/…` |
| Every text binding is redacted in logs | `grep -c 'discord.com/api/webhooks\|github_pat_\|ghp_' $TAIL` | `0` |
| One `env` per isolate | Per queue, compare the batches with the batches that logged `worker.ready` (the command below the table). Do not compare `worker.ready` with all invocations: fetches and cron runs land on other isolates than queue batches. | For each queue, far fewer `worker.ready` than batches, because consecutive batches reuse an isolate |
| Queue names reach `batch.queue` as configured | `grep -c worker.queue.unknown $TAIL` | `0` |
| Log lines are searchable by field | In the dashboard, open Workers & Pages, then `ai-news-tracker-next-dev`, then Logs, and filter on the field `event` = `worker.ready` | Report whether the field filter works, or only a text search does |
| CPU fits the ChatGPT page poll and a read | `grep -c exceededCpu $TAIL` | `0` |
| A compressed page under the 16 MiB cap, and timeouts during a body read | `grep -c 'response_too_large\|"timeout"' $TAIL` | `0`. A non-zero count goes in the report with its source. |
| The model answers through Command Code | `grep -c llm.target_failed $TAIL` and the readings query above | `0`, or only on the first target |
| GitHub with the token, within its rate limit | `d1 execute … --command "SELECT key, status FROM entries WHERE key LIKE 'github/%'"` and `grep -c rate_limited $TAIL` | Three `listed` entries, and `0` |
| The maintainer channel receives a real notice | Only when an incident has been open 30 minutes or failed three times. Check the channel if step 9.5 showed an incident. Otherwise the owner may choose to raise one on purpose: see [Rehearsing a maintainer notice](#rehearsing-a-maintainer-notice). | One card per incident, and one recovery card when it clears |
| Consumer batches | In `$TAIL`, the poll and read queue events | One message per batch |

The per-queue `worker.ready` count prints one line per queue:

```sh
jq -rn '[inputs | select(.event.queue? != null) | {queue: .event.queue, ready: any(.logs[]?.message[]? | strings | fromjson? | .event?; . == "worker.ready")}] | group_by(.queue)[] | "\(.[0].queue): \(length) batches, \(map(select(.ready)) | length) worker.ready"' $TAIL
```

Stop the tail with Ctrl-C when the checks are done. Delete the capture file once the report is written.

## Reporting a failure

When a command fails or a check does not match, stop and send the owner:

1. The step number and the exact command.
2. Its full output, with every secret value and webhook URL replaced by `[redacted]`. Account ids and resource ids may stay.
3. The Worker log lines around the failure, from the tail capture: the events with `"level":"error"` or `"level":"warn"`, and any `exception` outcome. These come from `grep -E '\\"level\\":\\"(error|warn)\\"|"outcome": *"exception"' $TAIL`. Check them for secrets before sending.
4. The output of `pnpm exec wrangler deployments list --env dev`, `git rev-parse HEAD` and `pnpm exec wrangler --version`.
5. The current status page: `curl -s $SITE/status`.

## Rehearsing a maintainer notice

**☁ OWNER CONFIRMS**, and only if the owner chooses to: it changes a secret in the Cloudflare account and makes the changelog source fail on purpose for about an hour. It settles the one check a healthy deployment cannot: that a real incident reaches the maintainer channel, and that its recovery follows.

It works by giving `GITHUB_TOKEN` a value GitHub refuses. The next changelog poll then fails with `unauthorized`, while the pages are still polled and nothing else changes: the repositories' known tags stay as they were, so no release is lost or announced twice. Restoring the token ends it.

The owner runs the `secret put` commands in their own interactive terminal, as in step 8, and needs the real GitHub token at hand for the restore.

1. Note the time, then set an invalid token. At the hidden prompt, type a value such as `invalid`:

   ```sh
   pnpm exec wrangler secret put GITHUB_TOKEN --env dev
   ```

2. Wait for the next changelog poll, at most 30 minutes. It fails, and an incident opens:

   ```sh
   pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command "SELECT subject, stage, failures, last_error_code, datetime(opened_at / 1000, 'unixepoch') AS opened_utc, announced_at FROM incidents"
   ```

   It shows one row: `changelog`, `poll`, `unauthorized`, and `announced_at` empty. The status page lists the changelog source as failing at the poll stage with `unauthorized`, and `curl -s $SITE/status | grep -c 所有来源运行正常` prints `0`. The maintainer channel is still quiet.

3. Thirty minutes after the incident opened, the next tick announces it. The maintainer channel receives one red card marked 🚨, titled "Polling the source changelog is failing", with the number of failures, the time it opened and the code `unauthorized`. `announced_at` is now set.

4. Restore the real token straight away, before the next poll:

   ```sh
   pnpm exec wrangler secret put GITHUB_TOKEN --env dev
   ```

   A failed poll backs off: the next one runs 60 minutes after the first failure, so there are about 30 minutes between the card and that poll. If the token is restored later, that poll fails too, the next one waits the full 60 minutes again, and the rehearsal just takes longer. The card is never sent twice for one incident.

5. The next poll succeeds. The incident row is gone, the status page prints `所有来源运行正常` again, and the maintainer channel receives one green card marked ✅, titled "Polling the source changelog has recovered", with how many times it failed and when it recovered. Releases the repositories published in the meantime are proposed by that poll as usual.

In all, it takes 60 to 90 minutes from step 1. Each `secret put` creates a new Worker version: after step 5, the live version is the latest one in `pnpm exec wrangler deployments list --env dev`. If something else goes wrong, restore the token first, then report as in [Reporting a failure](#reporting-a-failure).

## Taking the route out of dry run

Taking the route out of dry run is **the owner's decision**, and nothing in this runbook makes it. Once out of dry run, the route posts to the news channel. That channel must still be the test channel named in step 0, and `DISCORD_NEWS_WEBHOOK` must point at it (step 8).

1. **The composition change, through a pull request.** In `src/composition.ts`, remove `dryRun: true` from the `changelog` → `news` route. The offline end-to-end test and `src/wrangler.test.ts` hold the route to dry run, so change what they expect with it. Run `mise run check` and `mise run test`, open the pull request, wait for CI, and merge it only with the owner's agreement, as in step 3. Then `git switch main && git pull`.
2. **☁ OWNER CONFIRMS: deploy**, exactly as in step 7: `pnpm exec wrangler deploy --env dev`. No secret changes.
3. **What to expect.**
   - Only deliveries planned after the deploy are posted. A delivery keeps the dry-run flag it was planned with, and an entry reaches an output at most once, so nothing already sent as a dry run is posted again, and rows still `pending` from before the deploy finish as dry runs.
   - A new release is posted once a page or repository publishes one, which may take days. Posts are at least 10 minutes apart. Between 23:00 and 07:00 Tokyo time (14:00–22:00 UTC) they wait until 07:00. A delivery that cannot be sent within 168 hours of being planned, not counting quiet hours, expires.
   - A fresh deployment, or a product or repository newly added to the composition, announces its newest release once, on its first poll, when that release is dated and less than 168 hours old (an older one goes on the timeline only). That is intended: it is the cold start, as in the first deployment.
4. **Verify.** The news channel shows a card in Simplified Chinese for each new release. Each has one `deliveries` row with `dry_run` 0, state `sent` and a `provider_message_id`:

   ```sh
   pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command \
     "SELECT e.title, d.state, d.dry_run, d.tier, d.provider_message_id, d.last_error_code, datetime(d.updated_at / 1000, 'unixepoch') AS at_utc FROM deliveries d JOIN entries e ON e.id = d.entry_id WHERE d.dry_run = 0 ORDER BY d.updated_at DESC LIMIT 20"
   ```

   A row in `failed`, or a `last_error_code`, goes in a report with the status page: a failing send opens a `news` incident at the deliver stage, which the maintainer channel announces as in [Rehearsing a maintainer notice](#rehearsing-a-maintainer-notice).
5. **Returning to dry run.** Put `dryRun: true` back, and the tests with it, through a pull request, and deploy again (**☁ OWNER CONFIRMS**). Deliveries planned after that deploy are dry runs. A delivery already planned for real keeps its flag: to stop those as well, pause notifications as in [Rolling back and deleting](#rolling-back-and-deleting).

## Adding Hacker News (the second deployment)

The first deployment (changelog only) is verified above. This section deploys the composition with the Hacker News source. Follow it from a `main` that contains the change. The route stays in dry run, as before.

### What changes

- **One more source.** `hn({ pollEveryMinutes: 5, top: 30 })` polls every five minutes on the existing poll queue. One poll makes four requests: the official top list from `hacker-news.firebaseio.com`, then three requests to the search API on `hn.algolia.com` (the front page, the stories it follows after they leave the front page, and the product-release scan). It also makes at most one `fast` model call, the title screen. When the search API fails or lags, up to 30 official requests replace it. A story that qualifies is read like a release: one story request, one page, at most 60 comment requests and one `deep` call.
- **One more route.** `hn>news` takes tier 1 and up, sends 10 minutes apart, holds during quiet hours (23:00–07:00 Tokyo) and expires after 6 hours. It is in **dry run**. It paces apart from `changelog>news`, so a burst of stories never delays a release.
- **The site.** This deploy also ships the redesigned reader site.
  - `/s/hn/trend` is added: the front page with each story's momentum line, then the stories that left the front page.
  - The navigation is 时间线 and 热榜. The status page keeps `/status` but is no longer in the navigation.
  - The timeline gains the hero (今日必读), the watched-tools panel, day groups and filters. The entry page gains the reasons panel.
  - The Worker serves `public/` as static assets: the source icons, the app icon and the Outfit font files. A Simplified Chinese site names no M PLUS 1p file.
  - The pages load one deferred script, `/assets/site.<hash>.js`. The Content Security Policy gains `script-src 'self'` and nothing else.
- **Unchanged.**
  - No binding, secret, queue, cron or migration is added. The source keeps its state in the existing `source_state` table.
  - Both APIs are public and take no key.
  - The changelog source and its route are untouched.

### Deploy

1. Run step 1 on that `main`.
2. Run step 6. The binding table is the same as before. `wrangler deploy --env dev` may print the three queue names as `inherited` in that table, while `--dry-run` prints `ai-news-tracker-next-{poll,read,deliver}-dev`. Go by the `Producer for` and `Consumer for` trigger lists.
3. Start a log capture as at the end of step 8, writing to a new file: `pnpm exec wrangler tail --env dev --format json > ../../../tail-personal-dev-hn.jsonl`.
4. **☁ OWNER CONFIRMS: deploy**, exactly as in step 7. The note on `inherited` queue names in step 2 applies to its binding table too.
5. Record the version: the latest in `pnpm exec wrangler deployments list --env dev`.

### Checks

Wait 30 minutes, which is six Hacker News polls, then check each item below. All of them are read-only. Use these variables:

- `TAIL=../../../tail-personal-dev-hn.jsonl`
- `SITE=https://ai-news-tracker-next-dev.fang2hou.workers.dev`
- `d1 execute … --command` stands for `pnpm exec wrangler d1 execute ai-news-tracker-next-dev --env dev --remote --command`.

Each poll writes one `hn.polled` log line. This command prints one row per poll with the poll's time, then `board`, `bulkHits`, `followed`, `followedRead`, `fallbackRequests`, `oldestBoardAgeSeconds`, `oldestBulkAgeSeconds`, `requests`, `stateOperations` and `entryOperations`:

```sh
jq -rn '[inputs | .logs[]?.message[]? | strings | fromjson? | select(.event? == "hn.polled")][] | [.time, .board, .bulkHits, .followed, .followedRead, .fallbackRequests, .oldestBoardAgeSeconds, .oldestBulkAgeSeconds, .requests, .stateOperations, .entryOperations] | @tsv' $TAIL
```

1. **The polls run.** The command above prints about one row every five minutes, each with `board` 30. This prints `0`, meaning no poll failed and nothing logged an error:

   ```sh
   grep -cE '\\"level\\":\\"error\\"|"outcome": *"exception"' $TAIL
   ```

2. **The trend page fills.**
   - `curl -s -o /dev/null -w '%{http_code}\n' "$SITE/s/hn/trend?all=1"` prints `200`. Without `?all=1` the page shows only the first 8 stories of the board.
   - `curl -s "$SITE/s/hn/trend?all=1" | grep -o '<td data-label="排名"' | wc -l` prints `30`: one rank cell per story on the board. The rank column is only in the board's table.
   - `curl -s "$SITE/s/hn/trend?all=1" | grep -o 'role="img"' | wc -l` counts the heat lines: at least `30`, one per board story, plus one per story in the section below the board. A story's first poll already gives it one point, so a story new to the board shows a dot with the sentence `热度 …，目前只有一次记录` (in the image's label); `暂无热度变化记录` appears only for a story with no point at all, which a healthy poll does not leave. After the first hour, the lines show how each story's heat moved.
   - The page's "数据更新于 X分钟前" shows at most ten minutes, and it shows no stale-board notice.
   - Once a published story leaves the front page, the page gains the section `已离开首页的帖子` below the board.
3. **The title-screen calls succeed.**
   - `grep -c 'hn.relevance.judged' $TAIL` is at least `1`.
   - `grep -c 'hn.relevance.failed' $TAIL` prints `0`.
   - The "门槛" column of the trend page shows `达到`, `观察中` or `无关`. `无关` marks a story judged unrelated, `达到` one that qualified, and `观察中` every other story, including one not yet judged, so the column alone cannot tell the two apart. The labels `core`, `adjacent` and `unrelated` exist only in the stored `verdict.label` (see the query below). At most 10 stories are screened per poll, so the first board is fully judged within three polls: confirm it with the query below, where `judged` reaches `tracked`.
   - The verdicts are stored:

     ```sh
     d1 execute … --command "SELECT count(*) AS tracked, sum(json_extract(value, '$.verdict') IS NOT NULL) AS judged FROM source_state WHERE source = 'hn' AND partition = 'track'"
     ```

4. **The search data age and the fallback count**, from the columns of the `hn.polled` rows:
   - `oldestBoardAgeSeconds` is how far the search index trails the front page. It stays below `1200` (the 20-minute `maxStaleMinutes`), because a staler board story is read from the official API instead. Values near 1200 mean the index runs close to the fallback threshold.
   - `fallbackRequests` is `0` in most polls. A few means the search index lagged more than 20 minutes for those board stories. `30` means the front-page request failed, and `grep -o 'hn.bulk_failed[^}]*' $TAIL` names the request and its code.
   - A poll whose `followedRead` is below `followed` lost some followed stories from the search index, or its by-id request failed. That is harmless and needs no action.
   - `oldestBulkAgeSeconds` covers the followed stories too. Their data is as old as their last change, so hours are normal there, and it says nothing about lag.

   Report the median and the largest value of `oldestBoardAgeSeconds` and `fallbackRequests`.
5. **Requests and store operations per poll, against the per-invocation limits.** Each poll runs as its own queue invocation. On the Workers Paid plan, an invocation may make 10,000 subrequests and 1,000 D1 queries (see [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and the platform README).
   - **Subrequests.** `requests` is every request the poll made. Each one through the guarded fetch costs about three subrequests: two DNS-over-HTTPS lookups and the request itself, plus three for every redirect. Expect `requests` 4, or at most 34 with a full fallback, which is at most about 100 subrequests.
   - **D1 queries.** `stateOperations` is one D1 query each, and `entryOperations` a few each. The engine adds a handful per job to claim the poll and record its schedule. Expect about 50 to 250 state operations, and `entryOperations` near 0, except when a story qualifies or is revised.
   - **Readings.** A reading of a story makes at most 62 requests (about 190 subrequests) and a few D1 queries.
   - These print the largest values seen:

     ```sh
     jq -n '[inputs | .logs[]?.message[]? | strings | fromjson? | select(.event? == "hn.polled")] | {polls: length, maxRequests: (map(.requests) | max), maxStateOperations: (map(.stateOperations) | max), maxEntryOperations: (map(.entryOperations) | max)}' $TAIL
     grep -ci 'too many\|D1_ERROR\|exceededCpu' $TAIL
     ```

     The second command prints `0`.
6. **The dry-run deliveries.** When a story qualifies and is read, it gets one row on `hn>news`, with `dry_run` 1 and state `pending` or `sent`, and nothing reaches the news channel. A quiet day may produce none in the first hours.

   ```sh
   d1 execute … --command "SELECT e.title, d.state, d.dry_run, d.tier, datetime(d.updated_at / 1000, 'unixepoch') AS at_utc FROM deliveries d JOIN entries e ON e.id = d.entry_id WHERE d.route = 'hn>news' ORDER BY d.updated_at DESC LIMIT 20"
   ```

7. **The state stays small.**

   ```sh
   d1 execute … --command "SELECT partition, count(*) AS rows, sum(length(value)) AS bytes FROM source_state WHERE source = 'hn' GROUP BY partition"
   ```

   After a day, expect:
   - `track`: at most about 230 rows (30 on the board, at most 100 followed, and the scan's candidates), about 250 KB.
   - `meta`: one row of about 25 KB.
   - `url`: one row per story seen in the last 72 hours.
   - `published` and `reading`: a few rows per story proposed.

8. **The reader site.** These need a browser and the deployed Worker; nothing here writes.
   - **Assets are served.** Each of these prints `200` and its content type, and `nosniff`:

     ```sh
     for path in /assets/icons/ycombinator.svg /assets/icons/claude.svg /assets/app/icon-64.png /assets/fonts/outfit/outfit-latin-wght-normal.woff2; do curl -s -o /dev/null -D - "$SITE$path" | grep -iE '^HTTP|^content-type|^x-content-type-options'; done
     curl -s -o /dev/null -w '%{http_code}\n' $SITE/_headers
     ```

     The last command prints `404`: `_headers` is configuration, not an asset. A font's response carries `cache-control: public, max-age=31536000, immutable`; an icon's carries `max-age=86400`.
   - **The pages render.** Each of `/`, `/?source=hn`, `/?source=changelog`, `/s/hn/trend`, `/s/hn/trend?all=1`, `/status` and one entry page (`/e/<id>` from the timeline) prints `200`, with `curl -s -o /dev/null -w '%{http_code}\n' "$SITE<path>"`. The timeline shows a hero once any entry with a tier is listed today or a tier-3 entry in the last 24 hours, and the watched-tools panel once a watched tool has shipped a versioned release since the deploy (the panel's state starts empty).
   - **Icons and fonts load.** Open the timeline and the trend page in Chrome, at full width and at 390 px wide (DevTools device toolbar). Every origin shows its icon on a white tile; an origin without an icon shows the plain tile, never a broken image. In DevTools › Network, filtered to Font, only `outfit-*.woff2` loads, from the Worker's own origin, and nothing loads from another host.
   - **No Content Security Policy violations.** With the DevTools console open, load each page above and scroll to the bottom. The console shows no `Refused to …` message. The Network panel shows the stylesheet and the script loading from `/assets/site.<hash>.css` and `.js` with status `200`.
   - **Motion and reduced motion.** On the timeline the gold hero slides in from the left and the dark panel from the right, once. Lines below the fold draw when they scroll into view. With DevTools › Rendering › Emulate CSS `prefers-reduced-motion: reduce`, a reload shows every line and shape in place with no motion.

Stop the tail when the checks are done, report the results, and delete the capture.

### Turning Hacker News off

**☁ OWNER CONFIRMS** at the deploy.

1. Remove `hn(…)` and the `hn` → `news` route from `src/composition.ts`. Return `src/wrangler.test.ts` to its single route, and return the e2e test and the offline harness to the changelog source alone, so the tests match. Merge the change through a pull request, as in step 3.
2. Deploy as in step 7. What to expect afterwards:
   - The `hn` polls stop. A poll message already queued logs `engine.poll.unknown_source` and does nothing.
   - `/s/hn/trend` answers 404, and its navigation item and page styles disappear.
   - Hacker News entries already listed stay on the timeline. A reading that was queued logs `engine.read.unknown_source` and leaves its entry as it was.
   - Rows still `pending` on `hn>news` are never sent, and a deliver message for that route logs `engine.deliver.unknown_route`. It is a dry-run route, so nothing reaches the channel either way.
   - The source's rows in `source_state` stop being written. Each expires within 72 hours of its last write.
3. Optionally, once the owner agrees, delete the source's state at once (**☁ OWNER CONFIRMS**): `d1 execute … --command "DELETE FROM source_state WHERE source = 'hn'"`.

For a quick stop without a code change, pause AI and notifications as in [Rolling back and deleting](#rolling-back-and-deleting). That stops reads and sends for both sources, while polling continues. To return to the first deployment's code, roll back to the version recorded in [What was verified before handing over](#what-was-verified-before-handing-over), which runs the same migrations.

## Turning submissions on

This section deploys the composition with reader submissions (`@tracker/source-submissions`). Follow it from a `main` that contains the change. The route stays in dry run.

### What changes

- **One more source**, `submissions`. It does not poll: entries arrive when someone submits a link.
  - **Reading.** Each submission is read once: one page request through the guarded fetch (1 MiB, 10 s), or one FxTwitter request for an X post, and one `deep` call.
  - **Publishing.** A submission with an importance of 3 or more is published and planned on the route. Anything else is declined with its reasons, and is still readable on the page.
- **One more route**, `submissions>news`. It takes every tier, sends 10 minutes apart, holds during quiet hours (23:00–07:00 Tokyo) and expires after 24 hours (the predecessor's submission expiry). It is in **dry run**.
- **The site.**
  - **The page.** `/s/submissions/` (navigation 投稿) shows the form, the criteria, the recent submissions with their review cards, and the MCP panel.
  - **Writes.** The Worker now takes POST at `/s/submissions/submit`, `/s/submissions/force` and `/s/submissions/mcp`, behind the write boundary: same-origin form posts only, JSON for MCP, 64 KiB. Every other path still answers 405 to a POST.
  - **The site's own host.** The write boundary takes form posts only from `SITE_ORIGIN` (`src/composition.ts`). On any other host, such as a custom domain added later, the form answers 403 until `SITE_ORIGIN` names that host. MCP clients, which send JSON without an `Origin`, are not affected.
  - **Publishing anyway.** `force` needs a platform that identifies readers. The Cloudflare platform identifies nobody yet, so the card never offers 还是要推送 and `force` answers 403.
- **Two secrets.**
  - `SUBMISSIONS_PASSPHRASE` is what the form asks for, compared in constant time.
  - `SUBMISSIONS_MCP_TOKEN` is the bearer token MCP clients send.

  Without them, the form answers 暂时无法投稿 and MCP answers 401. Each logs an error.
- **Unchanged.** No binding, queue, cron or migration. The source keeps its recent list in `source_state` (partition `recent`, at most 50 rows).

### Deploy

1. Run step 1 on that `main`, then step 6. The binding table is the same as before.
2. **☁ OWNER CONFIRMS: set the two secrets**, in the owner's own terminal as in step 8. Use two different random values, for example from `openssl rand -base64 24`, and keep them in the password manager:

   ```sh
   pnpm exec wrangler secret put SUBMISSIONS_PASSPHRASE --env dev
   pnpm exec wrangler secret put SUBMISSIONS_MCP_TOKEN --env dev
   pnpm exec wrangler secret list --env dev
   ```

   The list shows both names among the others.
3. **☁ OWNER CONFIRMS: deploy**, exactly as in step 7, with a log capture: `pnpm exec wrangler tail --env dev --format json > ../../../tail-personal-dev-submissions.jsonl`.
4. Record the version: the latest in `pnpm exec wrangler deployments list --env dev`.

### Checks

Use `SITE=https://ai-news-tracker-next-dev.fang2hou.workers.dev` and `TAIL=../../../tail-personal-dev-submissions.jsonl`. Checks 1 to 3 are read-only. Check 4 makes one model call and is the owner's.

1. **The page renders.**
   - `curl -s -o /dev/null -w '%{http_code} %header{cache-control}\n' $SITE/s/submissions/` prints `200 public, max-age=60, stale-while-revalidate=300`.
   - `curl -s $SITE/s/submissions/ | grep -c 'name="passphrase"'` prints `1`, and the page shows the MCP panel with `$SITE/s/submissions/mcp` in its snippet.
   - In Chrome, at full width and at 390 px: the form, 收录标准, and the MCP panel. 复制配置 copies the snippet. The console shows no `Refused to …` message.
2. **The write boundary refuses what it should.** Each prints the status shown:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -X POST $SITE/s/submissions/submit -H 'content-type: application/x-www-form-urlencoded' --data 'url=https://example.com/'   # 403: a form without the site's Origin
   curl -s -o /dev/null -w '%{http_code}\n' -X POST $SITE/s/submissions/submit -H 'content-type: application/x-www-form-urlencoded' -H 'origin: https://evil.example' --data 'url=https://example.com/'   # 403
   curl -s -o /dev/null -w '%{http_code}\n' -X POST $SITE/s/submissions/force -H 'content-type: application/x-www-form-urlencoded' -H "origin: $SITE" --data 'url=https://example.com/'   # 403: nobody is identified
   curl -s -o /dev/null -w '%{http_code}\n' $SITE/s/submissions/mcp   # 405
   curl -s -o /dev/null -w '%{http_code}\n' -X POST $SITE/   # 405, as before
   ```

3. **MCP answers only with the token.** With `TOKEN` set to the secret's value in the owner's terminal:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -X POST $SITE/s/submissions/mcp -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'   # 401
   curl -s -X POST $SITE/s/submissions/mcp -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq -r '.result.tools[].name'
   ```

   The second prints `submit_item`, `list_submissions` and `get_submission`.
4. **☁ OWNER CONFIRMS: one submission.** On the page, submit a public article with the passphrase.
   - The page comes back with it first, marked 审核中.
   - Within a few minutes a reload shows 已收录 or 未收录. Hovering the label shows the card: the reason, the four rubric rows with their reasons, and the importance band.
   - The entry and its delivery:

     ```sh
     d1 execute … --command "SELECT e.title, e.status, e.outcome, e.tier, d.state, d.dry_run FROM entries e LEFT JOIN deliveries d ON d.entry_id = e.id WHERE e.source = 'submissions' ORDER BY e.first_seen_at DESC LIMIT 5"
     ```

     A published one has one `submissions>news` row with `dry_run` 1. A declined one has none.
   - `grep -cE '\\"level\\":\\"error\\"' $TAIL` prints `0`.
   - Submitting the same link again returns to the same entry, and makes no second model call.
5. **The recent list stays small.** `d1 execute … --command "SELECT count(*) FROM source_state WHERE source = 'submissions' AND partition = 'recent'"` prints at most `50`.

Stop the tail when the checks are done, report the results, and delete the capture.

**What only a real deployment settles:**
- how the deep model scores and words real submissions;
- that real pages read through the guarded fetch (DNS-over-HTTPS, redirects, the 1 MiB and 10 s bounds) and FxTwitter;
- that real MCP clients accept the endpoint;
- how the review card opens on a touch screen in Safari.

### Turning submissions off

**☁ OWNER CONFIRMS** at the deploy.

1. Remove `submissions(…)` and the `submissions` → `news` route from `src/composition.ts`, with `src/wrangler.test.ts` and the e2e test, through a pull request.
2. Deploy as in step 7. What to expect afterwards:
   - `/s/submissions/` answers 404 and leaves the navigation.
   - The three POST paths answer 405.
   - Published submissions stay on the timeline.
   - Rows still `pending` on `submissions>news` are never sent. It is a dry-run route.
3. Optionally delete the secrets (`pnpm exec wrangler secret delete SUBMISSIONS_PASSPHRASE --env dev`, and the token) and the recent list (`d1 execute … --command "DELETE FROM source_state WHERE source = 'submissions'"`), each **☁ OWNER CONFIRMS**.

## Automatic deployment

`.github/workflows/deploy.yml` deploys `deployments/personal` (`env: dev`, Worker `ai-news-tracker-next-dev`) on `push` to `main` and on manual `workflow_dispatch` from `main`, after `mise run check`, `mise run test`, and a `wrangler deploy --env dev --dry-run` bundle check pass. Pull requests run `.github/workflows/ci.yml` only and never deploy.

The workflow serializes deploys under the concurrency group `deploy-personal-dev` with `cancel-in-progress: false` so overlapping pushes to `main` do not race or cancel an active deploy, and invokes the package-pinned Wrangler with `pnpm exec wrangler deploy --env dev`. Worker runtime secrets stay on Cloudflare and are untouched by `wrangler deploy`, and all routes remain in `dryRun: true` unless changed in `src/composition.ts`.

Configure two GitHub Actions repository secrets before merging changes that trigger it:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token scoped to the target account (`fang2hou`) with **Account → Workers Scripts: Edit** and **Account → Queues: Edit**. |
| `CLOUDFLARE_ACCOUNT_ID` | The confirmed Cloudflare account ID (not committed to `wrangler.jsonc`). Setting it explicitly avoids account auto-discovery so the token does not need **Account Settings: Read** and always targets the intended account. |

## Rolling back and deleting

Every action in this section is **☁ OWNER CONFIRMS**.

- **Pause.** Set `PAUSE_AI` (no model calls) or `PAUSE_NOTIFICATIONS` (no sends) to `"true"` under `env.dev.vars` in `wrangler.jsonc`, merge the change through a pull request, and deploy (step 7). Polling and the site keep running.
- **Stop the schedule.** Set `env.dev.triggers.crons` to `[]`, merge it, and deploy. Commenting the key out does not remove a cron.
- **Roll back the code.** `pnpm exec wrangler deployments list --env dev` lists the versions. `pnpm exec wrangler rollback <version-id> --env dev` returns to one of them, or without an id to the previous one.
  - Migrations are never rolled back. A version older than the database's newest migration refuses to run ("The database has migrations this code does not know", `invalid_config`), so every invocation fails.
  - Roll back only to a version that has the same migrations, and fix forward otherwise.
- **Delete everything this runbook created.** This loses all data, cannot be undone, and leaves the predecessor untouched:

  ```sh
  pnpm exec wrangler delete --env dev
  pnpm exec wrangler queues delete ai-news-tracker-next-poll-dev
  pnpm exec wrangler queues delete ai-news-tracker-next-read-dev
  pnpm exec wrangler queues delete ai-news-tracker-next-deliver-dev
  pnpm exec wrangler d1 delete ai-news-tracker-next-dev
  pnpm exec wrangler r2 bucket delete ai-news-tracker-next-blobs-dev
  ```

  - `wrangler delete` removes the Worker, its secrets and its cron.
  - R2 refuses to delete a bucket that still holds objects. Empty it first in the dashboard (R2, then the bucket, then select all objects and delete).
  - After deleting, put the `PLACEHOLDER-` value back in `wrangler.jsonc` through a pull request.

## Beside the predecessor

Every resource name contains `-next`:

| Resource | Name |
| --- | --- |
| Worker | `ai-news-tracker-next-dev` |
| Database | `ai-news-tracker-next-dev` |
| Bucket | `ai-news-tracker-next-blobs-dev` |
| Queues | `ai-news-tracker-next-{poll,read,deliver}-dev` |

The cron belongs to this Worker alone. `src/wrangler.test.ts` fails if any of these names matches one of the predecessor's. Both systems read the same pages and repositories. With the same GitHub token, they share its hourly allowance, and this deployment plans to use at most half of it.

## What was verified before handing over

- **Offline:**
  - `src/e2e.test.ts` drives the composition end to end.
  - `mise run check` typechecks `src/worker.ts` against `@cloudflare/workers-types`.
  - `wrangler deploy --dry-run` bundles it. The bundle has no `node:` import and needs no `nodejs_compat` flag, because the AI SDK guards every use of `process`.
- **In local workerd:** on 2026-12-01, `wrangler dev --env dev --local` ran with local D1, R2 and queues and no account. In that run:
  - The migrations applied on D1's SQLite, and the site and the status page rendered.
  - A scheduled tick polled the three pages through the guarded fetch and DNS over HTTPS, and proposed their releases through the poll queue.
  - Reads and GitHub recorded `secret_missing` incidents, because no secrets were set.
- **On Cloudflare:** on 2026-12-01, this runbook deployed commit `7b21b793acf909051fd2c4b2c20abde8dd47ef44` (#37) to the `dev` environment, changelog source only, route in dry run. The live version after the secrets is `bd42e9ba-ae11-49ea-b6e2-7bb11d1ff693`. In that run:
  - Every step 9 item passed. The cron fired every minute after about nine minutes. All three migrations were recorded. Jobs ran on all three queues. The site, an entry page and the status page answered 200, with seven entries on the timeline. Five dry-run delivery rows advanced one per ten minutes, and nothing was posted to the news channel. No incident opened.
  - Every step 10 row passed except the two below. The dashboard's structured field filter (`event` = `worker.ready`) returned exactly the `worker.ready` records, so log lines are searchable by field. The largest CPU time in 45 invocations was 956 ms, every reading was made by the first model target, and GitHub was not rate limited.
  - Still open: keys containing NUL, because no source writes one, and a real maintainer notice, because no failure occurred. [Rehearsing a maintainer notice](#rehearsing-a-maintainer-notice) can settle the second.

## Wrangler configuration, as checked

These points were checked on 2026-12-01 against the Cloudflare documentation pages below, and with `wrangler deploy --dry-run` and the pinned Wrangler:

- [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [Environments](https://developers.cloudflare.com/workers/wrangler/environments/)
- [Configure queues](https://developers.cloudflare.com/queues/configuration/configure-queues/)
- [Batching and retries](https://developers.cloudflare.com/queues/configuration/batching-retries/)
- [Queues limits](https://developers.cloudflare.com/queues/platform/limits/)
- [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/)
- [Static assets](https://developers.cloudflare.com/workers/static-assets/), [its routing](https://developers.cloudflare.com/workers/static-assets/binding/) and [its headers](https://developers.cloudflare.com/workers/static-assets/headers/)

What the configuration relies on:

- `assets` is inheritable, so the top-level `{ "directory": "./public" }` applies to `env.dev` too (`wrangler deploy --dry-run --env dev` reads its files). A request that matches no file goes to the Worker, which serves the stylesheet at `/assets/site.<hash>.css` and every page. Headers from `_headers` apply only to responses served from the assets, never to the Worker's, and the file itself is not served ([Static assets](https://developers.cloudflare.com/workers/static-assets/), [Headers](https://developers.cloudflare.com/workers/static-assets/headers/)).
- An environment does not inherit bindings (`vars`, `d1_databases`, `r2_buckets`, `queues`), so all of them are declared under `env.dev`. `name` is set there explicitly.
- Queue consumers:
  - `max_batch_size` is 1 for polls, so each poll gets its own invocation and budget. It is 1 for reads, which make one model call each, and 10 for deliveries.
  - `max_retries` is 3, the default. A message that runs out of retries without a dead letter queue is deleted.
  - A handler that throws retries the whole batch. A message the handler neither acknowledges nor retries is acknowledged when the handler returns. The entry points settle each message themselves.
- Crons run in UTC. `* * * * *` fires every minute.
- `compatibility_date` is 2026-11-17.
