# @tracker/deployment-personal

The owner's personal deployment: Simplified Chinese, on Cloudflare, with the changelog, Hacker News and reader-submission sources. It is one production Worker, `ai-news-tracker`, served at <https://ai-news-tracker.fang2hou.com>, and it posts to the news channel for real. GitHub Actions deploys it on every push to `main`. It replaces the predecessor, an earlier implementation whose repository, Workers, database, bucket and queues the owner has deleted.

| File | Holds |
| --- | --- |
| `src/composition.ts` | The deployment: locale, site origin, model targets, watch list, thresholds, outputs, the routes, the daily brief and the weekly report. The Worker, the offline test and the local run all use it; only the model, the platform and the secrets differ. |
| `src/worker.ts` | The Worker module: `cloudflare(composition(), { site: createSite })`. Typechecked against the official Workers types (`tsconfig.worker.json`). |
| `wrangler.jsonc` | The one production Worker, with no environments: its custom domain, `workers.dev` and Preview URLs, its cron, the D1 database, the R2 bucket, three queues and Workers AI for PDF text. |
| `src/offline.ts`, `fixtures/` | The composition on `memoryRun` from the memory platform, with saved pages, saved GitHub answers, the Hacker News source's scripted Hacker News, an offline model made of each source's offline answers, and made-up secrets. Only the fixtures and the secrets are this deployment's own. `offlineRun({ locale })` runs it in another locale, and the offline model writes in that locale. |
| `src/offline.test.ts` | Runs the offline composition in English and Japanese and checks that the pages are in that language, with no Chinese offline text. |
| `src/e2e.test.ts` | The whole path on the memory platform: a new release posted to the news webhook, an unchanged page, an edited release, and a failing page with its maintainer notices; a Hacker News story that qualifies, is read with its discussion, is listed, shows its heat line on the trend page and is posted once; a burst of Hacker News stories that does not delay a release on the changelog route; submissions, declined, published and posted once; and the daily brief, written at 07:30, posted once at 08:00, and skipped on a quiet day; and the weekly report, written on Monday from the week's originals, on the site at 09:00 and never posted. |
| `src/site-pin.test.ts` | Pins the changelog-only site byte for byte, from the composition with the changelog source and its route alone, and the daily brief's empty archive. |
| `src/write-issue.ts` | Writes one digest issue on this machine from production data read with `SELECT` alone: see [Writing a brief by hand](#writing-a-brief-by-hand). |
| `src/wrangler.test.ts` | Holds `wrangler.jsonc` to one Worker with no environments, resources named after it, the entry points' queue-name rule, the custom domain of `SITE_ORIGIN`, and Preview URLs; and holds the model chain's time limits to the read lease and the digest lease. |
| `src/reread.ts`, `src/reread-cli.ts`, `src/wrangler-d1.ts` | `mise run reread`: the operator's re-read of production entries, through the Cloudflare store over `wrangler d1 execute --remote`. See [Re-reading entries](#re-reading-entries). |
| `src/reread.test.ts` | The command's arguments, its preview, refusals and confirmation against a SQLite database reached the way Wrangler reaches D1, and a re-read end to end on the offline composition: an Orca release read as nothing, re-read with one pinned model, listed, linked on the panel and posted once, left alone by `auto`, then posted once more, marked as updated, by `send`. |
| `src/serve.ts` | `mise run serve`: the reader site, locally and offline, with the static assets (`public/` and the shared files from `@tracker/ui`) served as the Worker would. `LOCALE=ja` (the default), `zh-CN` or `en` picks the language of the demo content. `SEED=offline` serves what the pipeline made of the saved fixtures instead. |
| `src/demo.ts`, `src/demo.test.ts` | The demo content for `mise run serve`, written straight into the memory stores in the chosen locale. It holds the design's strings, a hero, the watched-tools panel (with an Orca row whose newest version has no reading yet and opens the one before), rows with a pulse, a figure and neither, a second page, the trend board, and deliveries that were sent, are waiting or were skipped below the route's floor. The test renders every page from it in all three locales. |
| `public/` | This deployment's own static assets: a file at `public/<path>` is served at `/<path>`, before the Worker runs. `public/_headers` gives every static asset, shared ones included, the security headers and their caching; it is not served. `mise run serve` serves the same files with the same headers (`src/static.ts`). |
| `src/build-assets.ts`, `out/public/` | Wrangler serves one directory, so its build step (`build.command` in `wrangler.jsonc`) copies `public/` and `@tracker/ui`'s `public/` (the app icon and the fonts) into `out/public/`, the `assets.directory`. A path in both is an error. `out/` is generated and ignored by git. |
| `public/assets/icons/` | Source marks named by `ICONS` in the composition as `/assets/icons/<file>`: Claude Code `claude.png`, Codex `openai.png`, Antigravity `ag-apple-touch-icon.png`, oh-my-pi `ohmypi.png`, Orca `orca-crop.png`, pi `pi.png`, Rex Terminal `rex.png`, OpenCode `opencode.png`, Cursor `cursor.png`, Hacker News `ycombinator.png`. Orca uses its own app artwork at its existing path so both archived and new entries show it. `claude.svg` and `ycombinator.svg` stay for entries stored before the new icons; nothing new names them. |
| `src/static.test.ts` | Checks that every source icon the composition names exists, that the app icon and the fonts come from `@tracker/ui`, that the build step copies exactly the assets, that each asset gets the security headers from exactly one `_headers` rule, and that the local run serves nothing outside the asset roots. |
| `../../.github/workflows/ci.yml`, `../../.github/workflows/deploy.yml` | `ci.yml` verifies every pull request and push with no Cloudflare credentials; `deploy.yml` verifies again and deploys `main`, and uploads a preview version only when run by hand: see [Continuous deployment](#continuous-deployment). |

## What it carries from the predecessor

These values come from the predecessor's `tools/local/seed.ts` and the configuration defaults it relies on (`packages/contracts/src/config.ts`), except the models row, which is this deployment's own choice:

| Setting | Value | Predecessor |
| --- | --- | --- |
| Pages | Claude Code (`code.claude.com/docs/en/changelog`, fetched as `.md`); Codex (`learn.chatgpt.com/docs/changelog`, `openai-desktop` parser, only entries tagged `codex-app`); Antigravity (`antigravity.google/docs/changelog`, fetched as `.md`, surfaces Antigravity App and Antigravity CLI) | `web_watchlist` |
| Repositories | `can1357/oh-my-pi`, `stablyai/orca`, `earendil-works/pi`: GitHub Releases, falling back to tags and the changelog file | `watchlist`, strategy `release_first` |
| Rex Terminal | [Official changelog](https://www.superlogical.com/rex/changelog), macOS releases including previews (`rex` parser) | New watch |
| Rex iOS | The same changelog, stable iOS releases only, no TestFlight previews (`rex-ios` parser), as its own watch and panel row. Windows and Server releases are never read. | New watch |
| OpenCode | `anomalyco/opencode` (the canonical repository; `sst/opencode` redirects to it), GitHub Releases with `tagPrefix: "v"` so only the product's own `v*` releases count: the repository also publishes `process-daemon-v*` releases as stable and `cli-rs-v*` native-CLI previews as prereleases | New watch |
| Cursor | [Official changelog](https://cursor.com/changelog), read from its RSS feed `cursor.com/changelog/rss.xml` (`cursor` parser): the newest 50 posts with full notes, which carry no version, so Cursor has no row in the watched-tools panel | New watch |
| Poll interval | 30 minutes, for pages and repositories alike | Pages every 30 minutes, repositories every 10 |
| Freshness | 168 hours for reading and revisions; 24 hours for notifications | `delivery.expiry_hours.changelog` |
| Revision threshold | 200 characters | `changelog.min_revision_diff_chars` |
| Route | Tier 1 and up, 10 minutes apart, expires after 24 hours, **live** | `min_tier: 1`, `delivery.min_interval_minutes`, `expiry_hours.changelog` |
| Hacker News | Every 5 minutes, the top 30, scoring, gate, relevance, refresh and push thresholds from the source defaults. The search API, `followLimit` and the product-release scan floors are this source's own: see `packages/source-hn/README.md`. | The `hn-top` source (`poll_interval_sec: 300`, `top_n`), `hn.*` and `push.*` defaults. `track_limit` has no equivalent: the rotation it sized is gone. |
| Hacker News route | Tier 1 and up, 10 minutes apart, expires after 6 hours, **live** | `min_tier: 1`, `delivery.min_interval_minutes`, `expiry_hours.hn` |
| Submissions route | Every tier, 10 minutes apart, expires after 24 hours, **live** | `expiry_hours.submission` |
| Models, both roles | `commandcode` `z-ai/glm-5.3-flash`, then `commandcode` `deepseek/deepseek-v4.1-flash`, sent `reasoning_effort: "high"` | Not carried over: the seed's `commandcode` profile used DeepSeek, then Haiku. This order is the personal deployment's own choice. DeepSeek's reasoning is always on, never `off`, because its latest model misbehaves with it off; `high` is a level Command Code lists for it (`off`, `low`, `high`, `max`), and `max` is avoided for latency. The reasoning tokens count toward the target's own `timeoutMs`: 120 s (the default) for GLM, then 240 s for DeepSeek, so the chain takes at most 6 minutes, and a slow GLM never leaves DeepSeek without time. |
| Read lease | 13 minutes (`ENGINE` in `src/composition.ts`, passed to the Worker, with the digest lease of 14 minutes: see [Daily brief](#daily-brief)), up from the engine's 10 | New: the changelog source asks the model a second time when the first answer finds nothing to report, so one read can run the chain twice (12 minutes). The lease holds both and a minute to settle, inside the 15 minutes a queue consumer may run; `src/wrangler.test.ts` checks both bounds and that a recheck after a first answer that took the whole chain still gets the whole chain. A reader that dies holds its entry 13 minutes before another takes it. |

The owner still has to decide three things:

- The repository labels. They default to the repository names (`oh-my-pi`, `orca`, `pi`), which appear in titles.
- The poll interval. Pages and repositories share one interval here.
- The model settings. The predecessor's `effort` and `max_output_tokens` have no field in the new model targets. Its other seed profiles (`hyper`, `openrouter`, `bedrock`) are not carried over, and there is no `bedrock` provider.

## The Worker and its resources

| Resource | Name | Binding |
| --- | --- | --- |
| Worker | `ai-news-tracker` | |
| Custom domain | `ai-news-tracker.fang2hou.com` (`SITE_ORIGIN`) | |
| `workers.dev` | `ai-news-tracker.fang2hou.workers.dev` | |
| Preview URLs | `<version>-ai-news-tracker.fang2hou.workers.dev`, and `b-<branch>-<hash>-ai-news-tracker.fang2hou.workers.dev` for a preview uploaded by hand | |
| D1 database | `ai-news-tracker` | `DB` |
| R2 bucket | `ai-news-tracker-blobs` | `BLOBS` |
| Queues | `ai-news-tracker-poll`, `ai-news-tracker-read`, `ai-news-tracker-deliver` | `POLL_QUEUE`, `READ_QUEUE`, `DELIVER_QUEUE` |
| Cron | `* * * * *` | |

All bindings are at the top level of `wrangler.jsonc`; there is no `env` block, so no Wrangler command takes `--env`. `src/wrangler.test.ts` fails if an `env` block comes back, or if a resource name carries `-next` or `-dev`.

Every route is **live**: each delivery is posted to `DISCORD_NEWS_WEBHOOK`. Only `PAUSE_NOTIFICATIONS` stops sends without a code change (see [Rolling back and deleting](#rolling-back-and-deleting)).

**What each host serves.**

- **The custom domain** is the site's origin: canonical links, the submission form's write boundary and the MCP snippet all name `SITE_ORIGIN`.
- **`workers.dev`** serves the same Worker. Pages render, but a browser's form post from that host answers 403, because the write boundary checks the request's `Origin` against `SITE_ORIGIN`. It stays on because Preview URLs are served on `workers.dev`.
- **Preview URLs** (`preview_urls`; Cloudflare's documentation now calls them [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/), and its separate "Previews" feature with bindings of its own is not used here) serve an uploaded version that is not deployed. Only HTTP requests reach that version: the cron and the queue consumers always run the deployed one. It runs against **the production resources**: the same D1 database, bucket, queues and secrets. Its requests do not appear in `wrangler tail` or Workers Logs. So:
  - A preview's first request applies any migration its code carries to the production database. The deployed version then refuses to run ("The database has migrations this code does not know") and answers 503 until `main` catches up. So a preview is never uploaded for a pull request automatically, and the manual preview refuses a branch whose `platforms/cloudflare/src/schema.ts` differs from the last commit `Deploy to Cloudflare` deployed (see [Continuous deployment](#continuous-deployment)).
  - A browser's form post on a preview answers 403, like `workers.dev`: the check is on `Origin`. An MCP request with the production `SUBMISSIONS_MCP_TOKEN` sends no `Origin` and is accepted: it writes the submission to the production database and enqueues its read on the production queue, where the deployed version reads it and, if published, posts it to the news channel.

## First deployment runbook

This runbook is written for an agent working from a fresh clone, with no other context. Follow the steps in order, and after each command compare the result with **Success looks like**. If they differ, stop and report (see [Reporting a failure](#reporting-a-failure)).

**☁ OWNER CONFIRMS** marks a step that creates, changes or deletes something in the Cloudflare account or the GitHub repository settings. Before running it, show the owner the exact command and wait for a yes. Every other step is local or read-only.

Run every command from `deployments/personal` unless the step says otherwise. Wrangler is pinned in this package, so always call it as `pnpm exec wrangler` (or `pnpm --dir deployments/personal exec wrangler` from the root), never as a global `wrangler` or `npx wrangler`.

### 0. What the owner provides

- **The Cloudflare account.** It must be the account on the **Workers Paid** plan whose `workers.dev` subdomain is `fang2hou`, and the zone `fang2hou.com` must be active on it, with no existing record for `ai-news-tracker.fang2hou.com`, for the custom domain. The free plan does not fit this deployment: it allows 10 ms of CPU per cron run or request, 50 subrequests and 50 D1 queries per invocation, and 5 cron triggers per account. Parsing the ChatGPT page and a model read need more.
- **Two Discord channels, each with a webhook.** The maintainer channel receives incident notices. The news channel receives every delivery: the routes are live. Neither may be one of the predecessor's channels.
- **The values of the six Worker secrets** below. The owner types or pastes each value in step 4. The agent never sees a value, and never writes one into a file, a command line, an environment file, shell history or a log.

  | Secret | What it is |
  | --- | --- |
  | `COMMAND_CODE_API_KEY` | The Command Code API key. Both model targets use it. Without it, every read fails with `secret_missing`. |
  | `GITHUB_TOKEN` | A GitHub token with public read access only. A fine-grained token with no permissions is enough. Without it, every repository fails the poll with `secret_missing`. |
  | `DISCORD_MAINTAINER_WEBHOOK` | The maintainer channel's webhook URL. |
  | `DISCORD_NEWS_WEBHOOK` | The news channel's webhook URL. Every route posts to it. |
  | `SUBMISSIONS_PASSPHRASE` | What the submission form asks for. A random value, for example from `openssl rand -base64 24`. |
  | `SUBMISSIONS_MCP_TOKEN` | The bearer token MCP clients send. A different random value. |

- **A Cloudflare API token for GitHub Actions** and the account id: see step 5.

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

### 3. The database, the bucket and the queues

The owner created them on 2026-12-02, and `wrangler.jsonc` holds the database id. To check them (read-only):

```sh
pnpm exec wrangler d1 list
pnpm exec wrangler r2 bucket list
pnpm exec wrangler queues list
```

**Success looks like:** `d1 list` shows `ai-news-tracker` with the id at `d1_databases[0].database_id` in `wrangler.jsonc`; `r2 bucket list` shows `ai-news-tracker-blobs`; `queues list` shows `ai-news-tracker-poll`, `ai-news-tracker-read` and `ai-news-tracker-deliver`.

To create them again after [deleting everything](#rolling-back-and-deleting) (**☁ OWNER CONFIRMS**):

```sh
pnpm exec wrangler d1 create ai-news-tracker
pnpm exec wrangler r2 bucket create ai-news-tracker-blobs
pnpm exec wrangler queues create ai-news-tracker-poll
pnpm exec wrangler queues create ai-news-tracker-read
pnpm exec wrangler queues create ai-news-tracker-deliver
```

When Wrangler asks "Would you like Wrangler to add it on your behalf?", answer `n`. Put the new `database_id` into `wrangler.jsonc` by hand, change nothing else, and merge it through a pull request.

You do not create the tables. The Worker creates them on its first invocation (see the platform README).

No dead letter queue is configured. A message that fails three times is dropped, and the next tick finds that work again in the database.

### 4. ☁ OWNER CONFIRMS: set the Worker secrets, before the first deploy

The routes are live, so the secrets go in before the first deploy: otherwise the cold start's deliveries fail on a missing webhook.

**The owner runs these commands in their own interactive terminal**, from `deployments/personal` after `wrangler login` (step 2). The agent does not run them: an agent's shell is not interactive, and Wrangler might read an empty or wrong value from it without complaint. Wrangler asks for each value with hidden input, so no value ever reaches a command line, a file, shell history or a log.

```sh
pnpm exec wrangler secret put COMMAND_CODE_API_KEY
pnpm exec wrangler secret put GITHUB_TOKEN
pnpm exec wrangler secret put DISCORD_MAINTAINER_WEBHOOK
pnpm exec wrangler secret put DISCORD_NEWS_WEBHOOK
pnpm exec wrangler secret put SUBMISSIONS_PASSPHRASE
pnpm exec wrangler secret put SUBMISSIONS_MCP_TOKEN
pnpm exec wrangler secret list
```

When the Worker does not exist yet, the first `secret put` asks whether to create it with that secret: answer yes. It creates an empty Worker with no cron and no consumers until the first deploy.

**Success looks like:** each `put` reports success, and `secret list` shows the six names, without their values. The names do not prove the values are right. The real check is in step 8: no `secret_missing` in the capture, and readings made by the Command Code models.

### 5. ☁ OWNER CONFIRMS: give GitHub Actions a Cloudflare token

In the Cloudflare dashboard, create an API token (My Profile › API Tokens › Create Token) from the **Edit Cloudflare Workers** template, as [Cloudflare's GitHub Actions guide](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) recommends, scoped to this account and to the zone `fang2hou.com`. Attaching the custom domain the first time needs **Workers Routes: Edit** on the zone, which the template includes; it needs no DNS permission. If a deploy still fails with an authorization error (for example on the queue consumers), add the permission the error names and run the workflow again.

Then store the two values in two GitHub environments (Settings › Environments › New environment › Environment secrets), or from a terminal with `gh secret set <name> --env <environment>`, which reads the value from a hidden prompt:

| Environment | Used by | Secrets | Deployment branches |
| --- | --- | --- | --- |
| `production` | `Deploy to Cloudflare` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | `main` only |
| `preview` | `Upload a preview version` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Any branch: a preview is uploaded from the branch it shows |

The same token may go in both, or a second token for `preview`; a preview upload needs the same permissions as a deploy, because it uploads to the same Worker. Neither environment is named by a job a pull request runs, and the preview job runs only from a manual run, which only people with write access can start.

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | The token above. |
| `CLOUDFLARE_ACCOUNT_ID` | The account id from step 2. A secret, so that it is never in the repository or a log. |

Nothing else is needed: the workflow's own `GITHUB_TOKEN` keeps `contents: read`.

Where the plan allows it, restrict `production` to `main` (Deployment branches and tags) and, optionally, add required reviewers to either environment. Do not restrict `preview` to `main`, or previews of other branches cannot start. **A private repository on GitHub Free cannot enforce these rules** (and may not offer environment secrets at all; then store the two values once as repository secrets, `gh secret set <name>`, which both jobs read). There, the token reaches any workflow file on any branch of this repository, including one changed in a pull request from such a branch. What keeps it from pull requests is that no job a pull request runs references a Cloudflare secret, that only people with write access can push branches here, and that a fork's pull request gets no secrets. Review every change to `.github/workflows/` before it runs.

### 6. Bundle without deploying (local)

```sh
pnpm exec wrangler deploy --dry-run --outdir dist
rm -rf dist
```

**Success looks like:**
- `Total Upload` is around 2.3 MiB, or 0.5 MiB gzipped.
- The binding table lists `POLL_QUEUE`, `READ_QUEUE`, `DELIVER_QUEUE`, `DB` (`ai-news-tracker`), `BLOBS` (`ai-news-tracker-blobs`), `PAUSE_AI` and `PAUSE_NOTIFICATIONS`.
- The command ends with `--dry-run: exiting now.`
- It first prints `[custom build] Assembled <n> static files in …/out/public/`.

CI runs the same bundle on every pull request, with no Cloudflare credentials.

### 7. Deploy (CI, on merge to `main`)

Merging to `main` is the deploy: the `Deploy to Cloudflare` job runs `wrangler deploy` once `Verify` passes and the commit is still the head of `main`. Merge as [CONTRIBUTING.md](../../CONTRIBUTING.md) describes, with `gh pr merge --squash --author-email "$(git config user.email)"`; a pull request that adds a database migration, or removes a source or its route, needs the owner's agreement first. To deploy `main` again without a change, start a new run: `gh workflow run deploy.yml --ref main -f mode=deploy` (**☁ OWNER CONFIRMS**); rerunning an older run fails on purpose.

**Success looks like:** in the job's log,
- the same bindings as step 6;
- the URLs `https://ai-news-tracker.fang2hou.workers.dev` and `ai-news-tracker.fang2hou.com (custom domain)`;
- the schedule `* * * * *`, the three queue consumers, and a version id. Record it.

`pnpm exec wrangler deployments list` shows the same version, with the message `main <commit>`.

If the domain fails to attach, or the subdomain is not `fang2hou`, stop and report. The site's canonical links come from `SITE_ORIGIN` in `src/composition.ts`, and changing it is the owner's decision.

Then start a log capture in a second terminal and leave it running through step 8. The Worker redacts secret values, but still check the capture before pasting any of it anywhere. It is written outside the repository:

```sh
cd deployments/personal
pnpm exec wrangler tail --format json > ../../../tail-personal.jsonl
```

### 8. Verify the deployment

A new cron trigger can take ten to fifteen minutes to start firing; on the first `-next` deployment it took about nine. No `scheduled` event in the first minutes is normal. Give it fifteen minutes, then check every item below. All of them are read-only. In the commands, `TAIL=../../../tail-personal.jsonl`, `SITE=https://ai-news-tracker.fang2hou.com`, and `d1 execute … --command` stands for `pnpm exec wrangler d1 execute ai-news-tracker --remote --command`.

The capture is `wrangler tail --format json` output: one indented JSON object per invocation, with `outcome`, `logs` (each with a `message` array whose first item is the Worker's log line, itself a JSON string), and an `event` that holds `cron` for a scheduled run, `queue` and `batchSize` for a queue batch, or `request` for a fetch. The `jq` commands read these objects; the `grep` commands search the raw text, where a log line's quotes appear escaped (`\"`). The `jq` commands need `jq` on the path (`jq --version`; `brew install jq` if it is missing). If `jq` reports a parse error at the end of the file, the last event was still being written: run it again. If a count looks wrong, read the capture directly before reporting.

1. **The scheduled run.** Scheduled events arrive about once a minute. This counts one per invocation:

   ```sh
   jq -n '[inputs | select(.event.cron? == "* * * * *")] | length' $TAIL
   ```

   The migrations ran: this lists every migration id, starting with `0001_engine_store`.

   ```sh
   d1 execute … --command "SELECT id, datetime(applied_at / 1000, 'unixepoch') FROM tracker_migrations"
   ```

   Each isolate logs `worker.ready` once. The capture started after the deploy, so it may have missed the first one, which carried the applied ids. Later isolates log `"applied":[]`. There is no `worker.migrate_failed` and no `worker.build_failed`:

   ```sh
   grep -o '\\"event\\":\\"worker\.[a-z_.]*\\"' $TAIL | sort | uniq -c
   ```

2. **A queue job.** Events from the queues `ai-news-tracker-poll` and `ai-news-tracker-read` appear. The first poll logs `changelog.polled` and `engine.entry.proposed`, and there is no `worker.queue.unknown`:

   ```sh
   grep -o '\\"event\\":\\"\(changelog\|engine\)\.[a-z_.]*\\"' $TAIL | sort | uniq -c
   ```

3. **The site pages.** Each of these prints `200`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' $SITE/
   curl -s -o /dev/null -w '%{http_code}\n' $SITE/status
   curl -s -o /dev/null -w '%{http_code}\n' "$SITE$(curl -s $SITE/ | grep -o '/e/[0-9a-f]\{64\}' | head -1)"
   curl -s -o /dev/null -w '%{http_code}\n' https://ai-news-tracker.fang2hou.workers.dev/
   ```

   After the first reads, the timeline lists the newest release of each page and repository: about seven entries. Their Chinese summaries come from the model.

4. **The deliveries are posted.**

   ```sh
   d1 execute … --command "SELECT e.title, d.route, d.state, d.dry_run, d.tier, d.provider_message_id, d.last_error_code, datetime(d.updated_at / 1000, 'unixepoch') AS at_utc FROM deliveries d JOIN entries e ON e.id = d.entry_id ORDER BY d.updated_at DESC LIMIT 20"
   ```

   Each fresh release has exactly one row, with route `changelog>news`, `dry_run` 0, and state `pending` or `sent`; a `sent` row has a `provider_message_id`. Sends are 10 minutes apart, so five rows take about 50 minutes to all reach `sent`. The news channel shows one card in Simplified Chinese per `sent` row.

   A fresh deployment announces the newest release of each page and repository once, on its first poll, when that release is dated and less than 24 hours old (an older one goes on the timeline only). That is the cold start, and it is intended.

   A row in `failed`, or a `last_error_code`, goes in a report with the status page: a failing send opens a `news` incident at the deliver stage, which the maintainer channel announces as in [Rehearsing a maintainer notice](#rehearsing-a-maintainer-notice).

5. **The status page.** `curl -s $SITE/status | grep -c 所有来源运行正常` prints `1` once every source is healthy. If it prints `0`, the page lists each failing source with its stage and error code. Report it, together with:

   ```sh
   d1 execute … --command "SELECT * FROM incidents"
   ```

Then run the checks of [Hacker News](#hacker-news) and [Submissions](#submissions).

### 9. Checks that only a real deployment can settle

These behaviors could not be verified offline. Record the result of each check in the report.

| Behavior | Check | Expected |
| --- | --- | --- |
| D1 supports `STRICT`, `RETURNING`, upserts with `WHERE`, and partial indexes | The first `worker.ready` lists the applied migrations. `d1 execute … --command "SELECT id FROM tracker_migrations"` | Every migration id, and no `worker.migrate_failed` |
| `claimNextDelivery` reads `UPDATE … RETURNING` rows from a batch | The delivery rows in step 8.4 | They reach `sent`. Rows stuck in `pending` after `not_before` mean the claim fails. |
| Integers stay integers | `d1 execute … --command "SELECT typeof(published_at), typeof(listed_at), typeof(first_seen_at) FROM entries LIMIT 3"` | `integer` (or `null` for an undated release) |
| The planner uses the partial indexes | `d1 execute … --command "EXPLAIN QUERY PLAN SELECT id FROM deliveries WHERE route = 'changelog>news' AND state = 'pending' ORDER BY tier DESC, created_at, id LIMIT 1"`, and the same for `SELECT id FROM entries WHERE source = 'changelog' AND wake_at IS NOT NULL AND wake_at <= 0 ORDER BY wake_at, id LIMIT 10` | `USING INDEX deliveries_route_pending`, then `USING INDEX entries_due` |
| D1 queries per invocation | `grep -ci 'too many\|D1_ERROR' $TAIL` | `0` |
| Keys containing NUL survive D1's binding | No current source writes such a key, so nothing can exercise it yet | Record it as open |
| Secrets are found by name (`Object.hasOwn(env, name)`) | `grep -c secret_missing $TAIL`, and `d1 execute … --command "SELECT model, COUNT(*) FROM readings WHERE created_at >= <CHECK_START_MS> GROUP BY model"`, where `<CHECK_START_MS>` is the epoch milliseconds noted before the check began (`date +%s000`) | `0`, and a non-empty result whose models are only `commandcode/deepseek/deepseek-v4.1-flash` and `commandcode/z-ai/glm-5.3-flash`. Older readings from earlier models do not count. |
| Every text binding is redacted in logs | `grep -c 'discord.com/api/webhooks\|github_pat_\|ghp_' $TAIL` | `0` |
| One `env` per isolate | Per queue, compare the batches with the batches that logged `worker.ready` (the command below the table). Do not compare `worker.ready` with all invocations: fetches and cron runs land on other isolates than queue batches. | For each queue, far fewer `worker.ready` than batches, because consecutive batches reuse an isolate |
| Queue names reach `batch.queue` as configured | `grep -c worker.queue.unknown $TAIL` | `0` |
| Log lines are searchable by field | In the dashboard, open Workers & Pages, then `ai-news-tracker`, then Logs, and filter on the field `event` = `worker.ready` | Report whether the field filter works, or only a text search does |
| CPU fits the ChatGPT page poll and a read | `grep -c exceededCpu $TAIL` | `0` |
| A compressed page under the 16 MiB cap, and timeouts during a body read | `grep -c 'response_too_large\|"timeout"' $TAIL` | `0`. A non-zero count goes in the report with its source. |
| The model answers through Command Code | `grep -c llm.target_failed $TAIL` and the readings query above, scoped to the check | `0`, or only on the first target |
| An answer that looks cut is not a failure | `grep -c 'llm.target_suspect\|llm.suspect_kept' $TAIL` | Any count. `llm.target_suspect`: a model's answer looked cut inside a code span and the next model was asked. `llm.suspect_kept`: no model answered cleanly, so the first such answer was used. Neither fails a read. |
| GitHub with the token, within its rate limit | `d1 execute … --command "SELECT key, status FROM entries WHERE key LIKE 'github/%'"` and `grep -c rate_limited $TAIL` | Three `listed` entries, and `0` |
| The news channel receives real posts | Step 8.4 | One card per `sent` row, and `discord.sent` in `$TAIL` |
| The maintainer channel receives a real notice | Only when an incident has been open 30 minutes or failed three times. Check the channel if step 8.5 showed an incident. Otherwise the owner may choose to raise one on purpose: see [Rehearsing a maintainer notice](#rehearsing-a-maintainer-notice). | One card per incident, and one recovery card when it clears |
| Consumer batches | In `$TAIL`, the poll and read queue events | One message per batch |
| A Preview URL serves the site | Upload a preview of `main` by hand (see [Continuous deployment](#continuous-deployment)) and open the URL in the job summary | `200` for `/` and `/status`, with the production data |

The per-queue `worker.ready` count prints one line per queue:

```sh
jq -rn '[inputs | select(.event.queue? != null) | {queue: .event.queue, ready: any(.logs[]?.message[]? | strings | fromjson? | .event?; . == "worker.ready")}] | group_by(.queue)[] | "\(.[0].queue): \(length) batches, \(map(select(.ready)) | length) worker.ready"' $TAIL
```

Stop the tail with Ctrl-C when the checks are done. Delete the capture file once the report is written.

## Continuous deployment

Validation and deployment are two workflows. `.github/workflows/ci.yml` (CI) runs `Verify` and `Validate commit history` on every pull request and push to `main`, with read-only permissions and no secrets; `.github/workflows/pr-title.yml` validates pull request titles. `.github/workflows/deploy.yml` (Deploy) runs on a push to `main` and by hand, and only in `fang2hou/ai-news-tracker`, so a copy of the repository never deploys. Its four jobs:

| Job | Runs on | Does |
| --- | --- | --- |
| `Verify` | Every push to `main` and every manual run | The same steps as CI's `Verify` (`.github/actions/verify`): `mise run check`, `mise run test`, and `wrangler deploy --dry-run`, on the commit this run deploys. No Cloudflare credentials. |
| `Check that the commit is still the head of main` | A push to `main`, or a manual run on `main` with mode `deploy`, after `Verify` passes | Fails when `main` has moved past this commit (`.github/actions/require-main-head`). No secret, and no concurrency group. |
| `Deploy to Cloudflare` | After the check above passes | Checks the head of `main` once more with the same action, then `wrangler deploy --message "main <commit>"`, in the `production` environment. |
| `Upload a preview version` | Only a manual run with mode `preview`, on the branch chosen in "Use workflow from", after `Verify` passes | Checks that the branch's migrations are exactly those of the last deployed commit, then `wrangler versions upload --preview-alias b-<branch>-<hash>`: a version that is uploaded but not deployed, in the `preview` environment. The job summary links its Preview URL. Only this job reads workflow runs (`actions: read`). |

No job that a pull request runs references a Cloudflare secret: the single Worker's previews share the production database, bucket, queues and secrets.

**Deploys.**
- They run one at a time and are never cancelled: a newer push waits for the running deploy.
- A rerun of an older run never deploys: older code over newer `main` could predate the database's newest migration and answer 503. "Re-run all jobs" fails in the check job, which sits outside the deploy's concurrency group so that a stale rerun fails there and never evicts a newer deploy waiting in that group's single pending slot. "Re-run failed jobs" may reuse that job's earlier success, so `Deploy to Cloudflare` checks the head of `main` again right before `wrangler deploy` and fails there, with a message naming the newer head.
- GitHub Actions keeps at most one running and one pending run in each concurrency group (the Deploy workflow's group for `main`, and `deploy-production`), and a newly queued run replaces the pending one. So a manual rerun can push out a newer run that was still waiting, which then never deploys. If that happens, or to deploy `main` again for any other reason, start a new run: `gh workflow run deploy.yml --ref main -f mode=deploy` (**☁ OWNER CONFIRMS**).
- Without the two secrets the job fails with a message naming them.

**Why previews never run for a pull request.** There is one Worker, so a preview uses the production database, bucket, queues and Worker secrets, and uploading it needs the production Cloudflare token. A preview job on `pull_request` would hand that token to whatever workflow file the pull request's branch carries. And a preview that is unmerged, or out of step with `main`, can advance the production database's migrations ahead of the deployed code, which then answers 503 until `main` catches up. Pull requests therefore run CI and the title check only.

**Uploading a preview by hand** (**☁ OWNER CONFIRMS**): `gh workflow run deploy.yml --ref <branch> -f mode=preview`. A preview applies the migrations it carries on its first request, against the production database, so its migrations must be exactly those of the code last deployed. Dispatch it from a branch that carries `deploy.yml`; merge `main` into an older branch first. The job finds the commit of the newest Deploy workflow run on `main`, among the latest 50, with a successful `Deploy to Cloudflare` job in any attempt (reading the workflow runs, with `actions: read`). Every deploy checks that its commit is the head of `main`, so that run holds the deployed commit even when a later rerun of it failed. The job fails without uploading when a read fails, when there is no such run, or when `platforms/cloudflare/src/schema.ts` on the branch differs from that commit's, in either direction. `main`'s head is not enough: a migration merged there is not on the production database until its deploy succeeds. Rebase the branch on the deployed commit, or wait for the deploy. A deploy made by `ci.yml`, before deployment moved to its own workflow, is not read; deploy `main` again (**☁ OWNER CONFIRMS**) to make previews available. The alias is `b-` and the branch name in lowercase with every other character a dash, cut to 39 characters, then a dash and the first 6 hexadecimal digits of the SHA-256 of the exact branch name, so `feature/Foo` and `feature-foo` get different aliases; the result is lowercase letters, digits and dashes, starts with a letter, and fits a DNS label together with `-ai-news-tracker`. Only HTTP requests reach a preview: the cron and the queue consumers keep running the deployed version. Its pages show the production data rendered by the branch's code. Its MCP endpoint is live, as described in [The Worker and its resources](#the-worker-and-its-resources). Uploaded versions stay in `wrangler versions list` and cost nothing while no traffic reaches them.

## Re-reading entries

When an entry was read wrongly (a one-off "nothing", a model that misbehaved, a bug fixed since), read it again and let the new result replace the old one. This replaces writing `UPDATE entries …` by hand. The design is in [Re-reading an entry](../../docs/design.md#re-reading-an-entry).

**☁ OWNER CONFIRMS** before every run without `--check`: it writes production rows, and with `auto` or `send` it can post to the news channel. Show the owner the exact command and its preview, and wait for a yes. `--check` only reads.

It needs what `wrangler d1 execute --remote` needs (the owner's Wrangler login, step 2), and a production database whose migrations are exactly those of the checkout: it first compares the database's migration ledger with the code and, when they differ, names the migrations missing on either side, reads no entry, writes nothing and exits 1. Before the Worker carrying `0005_reread` is deployed, it says `The database lacks the migrations 0005_reread`; when production is ahead of the checkout, update the checkout.

```sh
mise run reread -- [--model <target>] [--delivery auto|send|skip] [--check] [--yes] <entry>...
```

An entry is its page's URL on the site or its 64-character id; several may be given. For example:

```sh
# Re-read two entries with the whole chain, delivering as a normal read would.
mise run reread -- https://ai-news-tracker.fang2hou.com/e/<id> <other id>

# Re-read one entry with DeepSeek alone, and post the result to Discord even past the deadline,
# marked as updated when the entry was already posted.
mise run reread -- --model deepseek/deepseek-v4.1-flash --delivery send https://ai-news-tracker.fang2hou.com/e/<id>
```

**What it does.** For each entry it prints where the entry stands (status, outcome, current reading and its model, last verdict, deliveries, any re-read already waiting) and, per route, what this re-read will do with the news channel. It refuses all of them and writes nothing when any is missing, belongs to a source this deployment does not have, or is being read right now. Then it asks `Type yes to go on` (`--yes` skips the question) and makes one guarded write per entry: a new revision, queued and due now, holding the request. The cron's next tick reads it within a minute or two, on the read queue like any read, so the pause switches hold it. A write that loses a race is reported, never forced: `a read began in between` means try again once the entry settles; `it changed twice while writing` means run the command again.

| `--delivery` | Does |
| --- | --- |
| `auto` (default) | As a read: delivers when the new verdict notifies at the route's tier floor and the route's deadline has not passed. It never makes a second message: an entry already posted (`sent`, or `unknown` because it may have been) gets nothing. |
| `send` | Also delivers after the deadline, with the route's whole lifetime from now. An entry already posted gets one new post headed `🔄 内容已更新`; the earlier message stays as it was. For Codex CLI entries, whose deadline is 0 on purpose, this sends what the route never sends otherwise. |
| `skip` | Plans and changes no delivery. A send already waiting before the re-read still goes out, with the document current then. |

A posted Discord message is never edited. A re-read posts at most one message per new reading and route, whatever retries or replays follow. Once a re-read has planned a marked post, the entry counts as posted even if that post then expired or failed: a later `auto` re-read or an ordinary read sends nothing, and only another `send` posts it, marked again.

**`--model`** names one target of the chain, by its `provider/model` name or the end of it: `commandcode/z-ai/glm-5.3-flash` (`z-ai/glm-5.3-flash`), with its 120 s limit, or `commandcode/deepseek/deepseek-v4.1-flash` (`deepseek-v4.1-flash`), with `reasoning_effort: "high"` and its 240 s limit. Every model call of that read, the changelog's second ask included, goes to that target alone, with no fallback; without `--model` the read uses the chain. One target never takes longer than the chain, so the read fits the 13-minute lease.

**What each result does.** A new document the rule publishes replaces the page's document and verdict, the tier up or down; an entry that was not listed is listed, and the tracked-tools panel links it. Neither result unlists a listed entry, so its page and links stay. A result that is nothing changes nothing: the old document, outcome and Discord message stay. A document the rule discards keeps the entry's outcome and Discord message, but the page shows the new document, as after any read: the re-read was asked for to replace what the page shows, and the new document is a real reading of the page. A failure that is not retried leaves the entry where it stood. Every earlier reading and verdict stays in the database.

**Checking the result.**

1. `mise run reread -- --check <entry>...` shows the new revision read (`revision n (read n)`), the reading's model, the last verdict and each delivery: `sent … message <id>, re-read post marked as updated` after a marked post, `re-read first post` after a first one.
2. The entry page and the timeline's tracked-tools panel show the new document.
3. In the Worker log: `engine.reread.settled` with the outcome and whether it replaced the result, then `discord.sent` for a post.

## Reporting a failure

When a command fails or a check does not match, stop and send the owner:

1. The step number and the exact command, or the failing GitHub Actions run's URL.
2. Its full output, with every secret value and webhook URL replaced by `[redacted]`. Account ids and resource ids may stay.
3. The Worker log lines around the failure, from the tail capture: the events with `"level":"error"` or `"level":"warn"`, and any `exception` outcome. These come from `grep -E '\\"level\\":\\"(error|warn)\\"|"outcome": *"exception"' $TAIL`. Check them for secrets before sending.
4. The output of `pnpm exec wrangler deployments list`, `git rev-parse HEAD` and `pnpm exec wrangler --version`.
5. The current status page: `curl -s $SITE/status`.

## Rehearsing a maintainer notice

**☁ OWNER CONFIRMS**, and only if the owner chooses to: it changes a secret in the Cloudflare account and makes the changelog source fail on purpose for about an hour. It settles the one check a healthy deployment cannot: that a real incident reaches the maintainer channel, and that its recovery follows.

It works by giving `GITHUB_TOKEN` a value GitHub refuses. The next changelog poll then fails with `unauthorized`, while the pages are still polled and nothing else changes: the repositories' known tags stay as they were, so no release is lost or announced twice. Restoring the token ends it.

The owner runs the `secret put` commands in their own interactive terminal, as in step 4, and needs the real GitHub token at hand for the restore.

1. Note the time, then set an invalid token. At the hidden prompt, type a value such as `invalid`:

   ```sh
   pnpm exec wrangler secret put GITHUB_TOKEN
   ```

2. Wait for the next changelog poll, at most 30 minutes. It fails, and an incident opens:

   ```sh
   pnpm exec wrangler d1 execute ai-news-tracker --remote --command "SELECT subject, stage, failures, last_error_code, datetime(opened_at / 1000, 'unixepoch') AS opened_utc, announced_at FROM incidents"
   ```

   It shows one row: `changelog`, `poll`, `unauthorized`, and `announced_at` empty. The status page lists the changelog source as failing at the poll stage with `unauthorized`, and `curl -s $SITE/status | grep -c 所有来源运行正常` prints `0`. The maintainer channel is still quiet.

3. Thirty minutes after the incident opened, the next tick announces it. The maintainer channel receives one red card marked 🚨, titled "Polling the source changelog is failing", with the number of failures, the time it opened and the code `unauthorized`. `announced_at` is now set.

4. Restore the real token straight away, before the next poll:

   ```sh
   pnpm exec wrangler secret put GITHUB_TOKEN
   ```

   A failed poll backs off: the next one runs 60 minutes after the first failure, so there are about 30 minutes between the card and that poll. If the token is restored later, that poll fails too, the next one waits the full 60 minutes again, and the rehearsal just takes longer. The card is never sent twice for one incident.

5. The next poll succeeds. The incident row is gone, the status page prints `所有来源运行正常` again, and the maintainer channel receives one green card marked ✅, titled "Polling the source changelog has recovered", with how many times it failed and when it recovered. Releases the repositories published in the meantime are proposed by that poll as usual.

In all, it takes 60 to 90 minutes from step 1. Each `secret put` creates a new Worker version: after step 5, the live version is the latest one in `pnpm exec wrangler deployments list`. If something else goes wrong, restore the token first, then report as in [Reporting a failure](#reporting-a-failure).

## Returning to dry run

A route can go back to dry run with `dryRun: true` on it in `src/composition.ts`. The offline end-to-end test, `src/site-pin.test.ts` and `src/wrangler.test.ts` hold the routes to live sends, so change what they expect with it, and merge it through a pull request: the merge deploys it.

- Deliveries planned after that deploy are dry runs: recorded as `sent` with `dry_run` 1, never posted.
- A delivery already planned for real keeps its flag. To stop those as well, pause notifications as in [Rolling back and deleting](#rolling-back-and-deleting).
- Going live again later posts only deliveries planned after that deploy: an entry reaches an output at most once, so nothing already sent as a dry run is posted again.

## Hacker News

The `hn` source and its route are part of the deployment.

### What it does

- **The source.** `hn({ pollEveryMinutes: 5, top: 30 })` polls every five minutes on the poll queue. One poll makes four requests: the official top list from `hacker-news.firebaseio.com`, then three requests to the search API on `hn.algolia.com` (the front page, the stories it follows after they leave the front page, and the product-release scan). It also makes at most one `fast` model call, the title screen. When the search API fails or lags, up to 30 official requests replace it. A story that qualifies is read like a release: one story request, one page, at most 60 comment requests and one `deep` call.
- **The route.** `hn>news` takes tier 1 and up, sends 10 minutes apart and expires after 6 hours. It is **live**. It paces apart from `changelog>news`, so a burst of stories never delays a release.
- **The site.** `/s/hn/trend` is the front page with each story's momentum line, then the stories that left the front page. The navigation is 时间线, 日报, 热榜 and 投稿; the status page keeps `/status` but is not in the navigation.
- Both APIs are public and take no key. The source keeps its state in the `source_state` table.

### Checks

Wait 30 minutes after the deploy, which is six Hacker News polls, then check each item below. All of them are read-only. Use the variables of step 8, with the step 7 capture.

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
   - `curl -s "$SITE/s/hn/trend?all=1" | grep -o '<td data-label="排名"' | wc -l` prints `30` plus one per story in the section below the board: both tables have the rank column, where a story that left the board shows when it left.
   - `curl -s "$SITE/s/hn/trend?all=1" | grep -o 'role="img"' | wc -l` counts the heat lines: at least `30`, one per board story, plus one per story in the section below the board. A story's first poll already gives it one point, so a story new to the board shows a dot with the sentence `热度 …，目前只有一次记录` (in the image's label); `暂无热度变化记录` appears only for a story with no point at all, which a healthy poll does not leave. After the first hour, the lines show how each story's heat moved.
   - The page's "数据更新于 X分钟前" shows at most ten minutes, and it shows no stale-board notice.
   - Once a published story leaves the front page, the page gains the section `已离开首页的话题` below the board.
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
6. **The deliveries.** When a story qualifies and is read, it gets one row on `hn>news`, with `dry_run` 0 and state `pending` or `sent`, and its card reaches the news channel. A quiet day may produce none in the first hours.

   ```sh
   d1 execute … --command "SELECT e.title, d.state, d.dry_run, d.tier, d.provider_message_id, datetime(d.updated_at / 1000, 'unixepoch') AS at_utc FROM deliveries d JOIN entries e ON e.id = d.entry_id WHERE d.route = 'hn>news' ORDER BY d.updated_at DESC LIMIT 20"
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
     for path in /assets/icons/ycombinator.png /assets/icons/claude.png /assets/app/icon-64.png /assets/fonts/outfit/outfit-latin-wght-normal.woff2; do curl -s -o /dev/null -D - "$SITE$path" | grep -iE '^HTTP|^content-type|^x-content-type-options'; done
     curl -s -o /dev/null -w '%{http_code}\n' $SITE/_headers
     ```

     The last command prints `404`: `_headers` is configuration, not an asset. A font's response carries `cache-control: public, max-age=31536000, immutable`; an icon's carries `max-age=86400`.
   - **The pages render.** Each of `/`, `/?source=hn`, `/?source=changelog`, `/s/hn/trend`, `/s/hn/trend?all=1`, `/status` and one entry page (`/e/<id>` from the timeline) prints `200`, with `curl -s -o /dev/null -w '%{http_code}\n' "$SITE<path>"`. The timeline shows a hero once any entry with a tier is listed today or a tier-3 entry in the last 24 hours, and the watched-tools panel once a watched tool has shipped a versioned release since the deploy (the panel's state starts empty).
   - **Icons and fonts load.** Open the timeline and the trend page in Chrome, at full width and at 390 px wide (DevTools device toolbar). Every origin shows its icon on a white tile; an origin without an icon shows the plain tile, never a broken image. In DevTools › Network, filtered to Font, only `outfit-*.woff2` loads, from the Worker's own origin, and nothing loads from another host.
   - **No Content Security Policy violations.** With the DevTools console open, load each page above and scroll to the bottom. The console shows no `Refused to …` message. The Network panel shows the stylesheet and the script loading from `/assets/site.<hash>.css` and `.js` with status `200`.
   - **Motion and reduced motion.** On the first load of the timeline the hero and the side panel rise 4 px into place, once, in 180 ms. A filter change keeps them still: the list cross-fades and only the chosen filter's dark background slides sideways. Lines below the fold draw when they scroll into view. With DevTools › Rendering › Emulate CSS `prefers-reduced-motion: reduce`, a reload shows every line and shape in place with no motion.

### Turning Hacker News off

**☁ OWNER CONFIRMS** at the merge, which deploys.

1. Remove `hn(…)` and the `hn` → `news` route from `src/composition.ts`. Remove its route from `src/wrangler.test.ts`, and return the e2e test and the offline harness to the other sources, so the tests match. Merge the change through a pull request. What to expect afterwards:
   - The `hn` polls stop. A poll message already queued logs `engine.poll.unknown_source` and does nothing.
   - `/s/hn/trend` answers 404, and its navigation item and page styles disappear.
   - Hacker News entries already listed stay on the timeline. A reading that was queued logs `engine.read.unknown_source` and leaves its entry as it was.
   - Rows still `pending` on `hn>news` are never sent, and a deliver message for that route logs `engine.deliver.unknown_route`.
   - The source's rows in `source_state` stop being written. Each expires within 72 hours of its last write.
2. Optionally, once the owner agrees, delete the source's state at once (**☁ OWNER CONFIRMS**): `d1 execute … --command "DELETE FROM source_state WHERE source = 'hn'"`.

For a quick stop without a code change, pause AI and notifications as in [Rolling back and deleting](#rolling-back-and-deleting). That stops reads and sends for every source, while polling continues.

## Submissions

The `submissions` source (`@tracker/source-submissions`) and its route are part of the deployment.

### What it does

- **The source.** It does not poll: entries arrive when someone submits a link.
  - **Reading.** Each submission is read once: one page request through the guarded fetch (1 MiB, 10 s), or one FxTwitter request for an X post, and one `deep` call.
  - **Publishing.** A submission is published and planned on the route when the model does not rate it unrelated to the readers (a `fit` of 0) and its importance is 3 or more. An unrelated submission is declined whatever its importance; anything else below 3 is declined too, with its reasons, and stays readable on the page.
- **The route**, `submissions>news`. It takes every tier, sends 10 minutes apart and expires after 24 hours (the predecessor's submission expiry). It is **live**.
- **The site.**
  - **The page.** `/s/submissions/` (navigation 投稿) shows the form, the criteria, the recent submissions with their review cards, and the MCP panel.
  - **Writes.** The Worker takes POST at `/s/submissions/submit`, `/s/submissions/force` and `/s/submissions/mcp`, behind the write boundary: same-origin form posts only, JSON for MCP, 64 KiB. Every other path answers 405 to a POST.
  - **The site's own host.** The write boundary takes form posts only from `SITE_ORIGIN`, `https://ai-news-tracker.fang2hou.com`. On `workers.dev` and on a Preview URL the form answers 403. MCP clients send JSON without an `Origin`, so an MCP request with the token is accepted on any host, a Preview URL included, and writes to the production database and queues.
  - **Publishing anyway.** `force` needs a platform that identifies readers. The Cloudflare platform identifies nobody yet, so the card never offers 还是要推送 and `force` answers 403.
- **Two secrets** (step 4). `SUBMISSIONS_PASSPHRASE` is what the form asks for, compared in constant time. `SUBMISSIONS_MCP_TOKEN` is the bearer token MCP clients send. Without them, the form answers 暂时无法投稿 and MCP answers 401. Each logs an error.
- The source keeps its recent list in `source_state` (partition `recent`, at most 50 rows).

### Checks

Use the variables of step 8. Checks 1 to 3 are read-only. Check 4 makes one model call and posts to the news channel when the link is published, so it is the owner's.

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
   curl -s -o /dev/null -w '%{http_code}\n' -X POST $SITE/   # 405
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

     A published one has one `submissions>news` row with `dry_run` 0, and its card reaches the news channel. A declined one has none.
   - `grep -cE '\\"level\\":\\"error\\"' $TAIL` prints `0`.
   - Submitting the same link again returns to the same entry, and makes no second model call.
5. **The recent list stays small.** `d1 execute … --command "SELECT count(*) FROM source_state WHERE source = 'submissions' AND partition = 'recent'"` prints at most `50`.

**What only a real deployment settles:**
- how the deep model scores and words real submissions;
- that real pages read through the guarded fetch (DNS-over-HTTPS, redirects, the 1 MiB and 10 s bounds) and FxTwitter;
- that real MCP clients accept the endpoint;
- how the review card opens on a touch screen in Safari.

### Turning submissions off

**☁ OWNER CONFIRMS** at the merge, which deploys.

1. Remove `submissions(…)` and the `submissions` → `news` route from `src/composition.ts`, with `src/wrangler.test.ts` and the e2e test, through a pull request. What to expect afterwards:
   - `/s/submissions/` answers 404 and leaves the navigation.
   - The three POST paths answer 405.
   - Published submissions stay on the timeline.
   - Rows still `pending` on `submissions>news` are never sent.
2. Optionally delete the secrets (`pnpm exec wrangler secret delete SUBMISSIONS_PASSPHRASE`, and the token) and the recent list (`d1 execute … --command "DELETE FROM source_state WHERE source = 'submissions'"`), each **☁ OWNER CONFIRMS**.

## Daily brief

The `daily` digest (`@tracker/digest`) is part of the deployment: `daily({ to: "news", closesAt: "07:30", publishAfterMinutes: 30, staleAfterHours: 4 })`.

### What it does

- **The window.** Each brief covers the entries listed from 07:30 one day to 07:30 the next, Tokyo time, and is named by the day it closes on: the brief of `2026-12-16` covers 2026-12-15 07:30 to 2026-12-16 07:30.
- **Writing.** At 07:30 (22:30 UTC the day before) the minute tick opens the day's issue and enqueues a `digest` job on `ai-news-tracker-read`. The job makes one `deep` call over the window's readings, on the reading chain with each target's limit doubled (GLM 240 s, then DeepSeek 480 s, so at most 12 minutes). The digest lease is 14 minutes (`ENGINE.issueLeaseMs`): the whole chain, a minute to gather the window, and a minute to settle, ending a minute inside the 15 minutes a queue consumer may run. `src/wrangler.test.ts` checks these bounds and runs a digest whose model takes the whole chain. The brief holds one of the read queue's two consumers while it is written, so readings that morning go through the other. A day with no listed entry, or none with a tier, is recorded as `skipped` with no model call and nothing published or sent.
- **Publishing.** At 08:00 (23:00 UTC) the brief appears at `/d/daily/<day>` and in the archive at `/d/daily`, titled by the day it closes on (`12月20日日报`) on its page, in the archive and in the page title, and one message goes to `DISCORD_NEWS_WEBHOOK`: the title `日报 · 12月20日 周日`, each section with links to the entries' pages, and a button to the brief on the site. The headline the brief is written with is not shown. A brief not sent by 11:30 is `expired` and stays on the site only.
- **The site.** The navigation is 时间线, 日报, 热榜 and 投稿.
- **Nothing else changes.** No new cron, queue, binding or secret: the existing minute tick and read queue carry it, and it posts to the news webhook the routes already use. `PAUSE_AI` holds the writing and `PAUSE_NOTIFICATIONS` holds the send, as for entries.

### Production effects of the change that added it

- **Migration `0002_digest_issues`.** The first invocation after the deploy creates the `issues` table and its two indexes. It only adds; nothing existing changes. Migrations never roll back: a rollback to an earlier version refuses to run ([Rolling back and deleting](#rolling-back-and-deleting)).
- **The first brief.** The first 07:30 Tokyo time after the deploy writes the first brief, and 08:00 sends it. A deploy between 07:30 and 11:30 Tokyo time writes and sends that morning's brief within minutes, because its period is open until 11:30; a deploy at any other time waits for the next morning.

### Checks

All read-only. After the first 08:00 following the deploy:

```sh
pnpm exec wrangler d1 execute ai-news-tracker --remote --command "SELECT id, state, attempts, item_count, model, send_state, last_error_code, send_error_code FROM issues ORDER BY period DESC LIMIT 7"
```

- The day's row is `written` with `send_state` `sent`, or `skipped` with a `skipped_reason` on a quiet day. `attempts` is 1 when the first model attempt succeeded.
- `/d/daily` lists the brief and `/d/daily/<day>` shows it; `/status` shows no 撰写 incident.
- The news channel has one message for the day, whose button opens the brief.
- Workers Logs have `engine.digest.written` (with `items` and `model`) and `engine.digest.sent` once per day, or `engine.digest.skipped`.

### Writing a brief by hand

`src/write-issue.ts` writes one brief on this machine as the Worker would, from production data read with `SELECT` statements alone. It copies the window's entries, readings and deliveries into a local SQLite database, calls the same writer through the same digest chain, and writes the issue, its Discord message and its input under `$TMPDIR/ai-news-tracker-issues` (or `--out`). Nothing is written to production. It needs Wrangler's login and `COMMAND_CODE_API_KEY` in its environment, read from a file and never printed:

```sh
node --env-file=<file with COMMAND_CODE_API_KEY> deployments/personal/src/write-issue.ts daily 2026-12-16
```

`--export <file>` reuses a saved export instead of reading production again. `--post` also posts the message to the webhook in `TEST_DISCORD_WEBHOOK`, which must be a test channel, never the news channel.

To have production write a day's brief again (**☁ OWNER CONFIRMS**): before 11:30 Tokyo time on that day, delete its row, `d1 execute … --command "DELETE FROM issues WHERE id = 'daily:<day>'"`. The next tick opens it again, writes it and sends it, so a brief already sent is sent a second time. After 11:30 a day's brief can no longer be written by production.

### Turning the brief off

**☁ OWNER CONFIRMS** at the merge, which deploys.

1. Remove `daily(…)` from `digests` in `src/composition.ts`, with its e2e test, through a pull request. What to expect afterwards:
   - No brief is opened, written or sent. A digest message already queued logs `engine.digest.unknown_digest` and does nothing.
   - `/d/daily` and every brief answer 404, and 日报 leaves the navigation.
   - The `issues` rows stay in the table.
2. Optionally delete them (**☁ OWNER CONFIRMS**): `d1 execute … --command "DELETE FROM issues WHERE digest = 'daily'"`.

## Weekly report

The `weekly` digest (`@tracker/digest`) is part of the deployment: `weekly({ weekday: 1, closesAt: "07:30", writeAfterMinutes: 30, publishAfterMinutes: 90, staleAfterHours: 24 })`, on the digest chain.

### What it does

- **The window.** Each report covers Monday 07:30 to the next Monday 07:30, Tokyo time, and is named by the Monday it closes on: the report of `2026-12-14` covers 2026-12-07 07:30 to 2026-12-14 07:30.
- **Writing, in steps.** At 08:00 on Monday (23:00 UTC on Sunday) the tick opens the week's issue, the same tick that may still be writing or retrying Monday's morning brief; the report does not wait for it. The first step reads everything listed in the week at that moment, including submissions, settles which later items supersede earlier ones and plans the report from an index of the week's readings, all of them whatever their tier; each next step writes one section from its items' original texts ([@tracker/digest](../../packages/digest/README.md#the-weekly-report)). Each step is its own `digest` job on `ai-news-tracker-read` with its own 14-minute lease, three attempts and backoff. Its model calls use the brief's chain with a longer first target (`WEEKLY_MODELS`): GLM waits 360 s, since a plan or section call reasons over the whole week and its answers came at 220 to 233 s, then DeepSeek keeps its 480 s, cut to what is left of the step's 13-minute deadline (about 420 s after a GLM timeout). The brief keeps GLM at 240 s. The report as a whole gets as many leases as it has steps: a plan and up to six sections, so at most seven leases and up to about 84 minutes of model time before retries. A failed step is retried from the draft it was given; earlier steps are kept, and a store or R2 failure is retried rather than failing the report. The lease is not a lock: after 14 minutes the next tick may claim the step again, and a step that overran still settles if nobody did. Each step holds one of the read queue's two consumers while it runs.
- **Publishing.** At 09:00 (00:00 UTC), or as soon as the last step finishes when that is later, the report appears at `/d/weekly/<Monday>` and in the archive at `/d/weekly`, titled by the day it comes out (`12月21日周报`) on its page, in the archive and in the page title; the headline the report is written with is not shown. It is never posted to Discord. The navigation is 时间线, 日报, 周报, 热榜 and 投稿.
- **A missed week.** A week whose writing has not begun by Tuesday 07:30 is left alone.

### Production effects of the change that adds it

- **Migration `0006_issue_drafts`** (**☁ OWNER CONFIRMS** at the merge): `ALTER TABLE issues ADD COLUMN draft_ref TEXT`, the reference of a step's draft while an issue is written in steps. It only adds; existing rows read it as null. It never rolls back.
- **No new cron, queue, binding, variable or secret.**
- **Load.** A week is at most seven `deep` calls (a plan and one per section), more on retries, each on GLM and on DeepSeek on fallback, plus one R2 read per original a section reads.
- **The first report.** A deploy before Monday 08:00 writes the first report that Monday from 08:00. A deploy between Monday 08:00 and Tuesday 07:30 writes that week's report within minutes. A deploy at any other time waits for the next Monday.

### Checks

All read-only. After the first Monday 09:00 following the deploy:

```sh
pnpm exec wrangler d1 execute ai-news-tracker --remote --command "SELECT id, state, attempts, item_count, model, draft_ref, last_error_code FROM issues WHERE digest = 'weekly' ORDER BY period DESC LIMIT 4"
```

- The week's row is `written` with `draft_ref` null, or `skipped` with a `skipped_reason`. While it is being written, `draft_ref` is set and the row alternates between `queued` and `writing`.
- Workers Logs have one `engine.digest.step` per step and then `engine.digest.written`.
- `/d/weekly` lists the report, `/d/weekly/<Monday>` shows it, and `/status` shows no 撰写 incident for `weekly`.

### Writing a report by hand

`src/write-issue.ts` writes the report as it writes a brief, running every step in turn with a lease's deadline each and a retryable failure tried again from the same draft up to the engine's three attempts, and saves each step's draft beside the issue, with the originals each step read listed in the Markdown:

```sh
node --env-file=<file with COMMAND_CODE_API_KEY> deployments/personal/src/write-issue.ts weekly 2026-12-14
```

The report lives on the site only, so `--post` is refused for it before anything is read.

The writer's model calls go through `undici` (a development dependency only, never in the Worker bundle) without Node's 300 s wait for response headers, so a call may run as long as its target allows, as in a Worker, whose subrequests have no set time limit within a queue consumer's 15 minutes. Every model answer is saved as it came, before any cleaning, as `<name>.answer-<step>-<attempt>-<call>.json`, and `--draft <name>.draft-N.json` continues a run from a saved draft at step N + 1. After the issue is written, `write_issue.prose_finding` is logged and listed under `findings` for every paragraph that stops mid-sentence, holds a run of item numbers, leaves a code span open or links nothing; a heading that does not fit its items is left to reading.

### Turning the report off

**☁ OWNER CONFIRMS** at the merge, which deploys. Remove `weekly(…)` from `digests` in `src/composition.ts`, with its tests, through a pull request. A step already queued logs `engine.digest.unknown_digest` and does nothing; `/d/weekly` answers 404 and 周报 leaves the navigation. The rows stay in `issues`.

## Rolling back and deleting

Every action in this section is **☁ OWNER CONFIRMS**.

- **Pause.** Set `PAUSE_AI` (no model calls) or `PAUSE_NOTIFICATIONS` (no sends) to `"true"` under `vars` in `wrangler.jsonc`, and merge the change through a pull request: the merge deploys it. Polling and the site keep running.
- **Stop the schedule.** Set `triggers.crons` to `[]`, and merge it. Commenting the key out does not remove a cron.
- **Roll back the code.** `pnpm exec wrangler deployments list` lists the versions. `pnpm exec wrangler rollback <version-id>` returns to one of them, or without an id to the previous one. The next merge to `main` deploys over a rollback, so fix forward on `main` before merging anything else.
  - Migrations are never rolled back. A version older than the database's newest migration refuses to run ("The database has migrations this code does not know", `invalid_config`), so every invocation fails.
  - Roll back only to a version that has the same migrations, and fix forward otherwise.
- **Stop deploying.** Disable the workflow (`gh workflow disable deploy.yml`), or delete the `CLOUDFLARE_API_TOKEN` secret: `Deploy to Cloudflare` and a manual preview then fail before touching Cloudflare.
- **Delete everything.** This loses all data and cannot be undone. Disable deploys first, or the next merge recreates the Worker:

  ```sh
  pnpm exec wrangler delete
  pnpm exec wrangler queues delete ai-news-tracker-poll
  pnpm exec wrangler queues delete ai-news-tracker-read
  pnpm exec wrangler queues delete ai-news-tracker-deliver
  pnpm exec wrangler d1 delete ai-news-tracker
  pnpm exec wrangler r2 bucket delete ai-news-tracker-blobs
  ```

  - `wrangler delete` removes the Worker, its secrets, its cron and its custom domain.
  - R2 refuses to delete a bucket that still holds objects. Empty it first in the dashboard (R2, then the bucket, then select all objects and delete).
  - After deleting, recreate the resources as in step 3 before deploying again.

## What was verified before handing over

- **Offline:**
  - `src/e2e.test.ts` drives the composition end to end, with every route live against a fake news webhook.
  - `mise run check` typechecks `src/worker.ts` against `@cloudflare/workers-types`.
  - `wrangler deploy --dry-run` bundles it with the production bindings. The bundle has no `node:` import and needs no `nodejs_compat` flag, because the AI SDK guards every use of `process`.
- **In local workerd:** on 2026-12-01, `wrangler dev --local` ran with local D1, R2 and queues and no account. In that run:
  - The migrations applied on D1's SQLite, and the site and the status page rendered.
  - A scheduled tick polled the three pages through the guarded fetch and DNS over HTTPS, and proposed their releases through the poll queue.
  - Reads and GitHub recorded `secret_missing` incidents, because no secrets were set.
- **On Cloudflare, before this Worker:** on 2026-12-01, the earlier runbook deployed commit `7b21b793acf909051fd2c4b2c20abde8dd47ef44` (#37) as the since-deleted `ai-news-tracker-next-dev` Worker, changelog source only, route in dry run. In that run:
  - The cron fired every minute after about nine minutes. All three migrations were recorded. Jobs ran on all three queues. The site, an entry page and the status page answered 200, with seven entries on the timeline. Five dry-run delivery rows advanced one per ten minutes. No incident opened.
  - Every check of step 9 passed except the two below. The dashboard's structured field filter (`event` = `worker.ready`) returned exactly the `worker.ready` records, so log lines are searchable by field. The largest CPU time in 45 invocations was 956 ms, every reading was made by the first model target, and GitHub was not rate limited.
  - Still open: keys containing NUL, because no source writes one, and a real maintainer notice, because no failure occurred. [Rehearsing a maintainer notice](#rehearsing-a-maintainer-notice) can settle the second.
- **Not yet verified on Cloudflare:** the production Worker itself, its custom domain, live posts to the news channel, Preview URLs, and the GitHub Actions deploy. Steps 7 to 9 settle them.

## Wrangler configuration, as checked

These points were checked against the Cloudflare documentation pages below, and with `wrangler deploy --dry-run` and the pinned Wrangler (4.164.0):

- [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/), the Preview URLs of `preview_urls`
- [Custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Versions and deployments](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/)
- [Configure queues](https://developers.cloudflare.com/queues/configuration/configure-queues/)
- [Batching and retries](https://developers.cloudflare.com/queues/configuration/batching-retries/)
- [Queues limits](https://developers.cloudflare.com/queues/platform/limits/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/)
- [Static assets](https://developers.cloudflare.com/workers/static-assets/), [its routing](https://developers.cloudflare.com/workers/static-assets/binding/) and [its headers](https://developers.cloudflare.com/workers/static-assets/headers/)

What the configuration relies on:

- One Worker with every binding at the top level, and no `env` block: `wrangler deploy` and `wrangler versions upload` take no `--env`.
- `preview_urls: true` gives each uploaded version a Preview URL, and `--preview-alias b-<branch>-<hash>` a stable one per branch (an alias starts with a lowercase letter, and with the Worker's name stays within 63 characters: at most 46 plus `-ai-news-tracker`). Preview URLs are served only on `workers.dev`, so `workers_dev` stays `true`. A preview runs one uploaded version against the production resources; the cron and the queues reach only the deployed version.
- `routes: [{ "pattern": "ai-news-tracker.fang2hou.com", "custom_domain": true }]` attaches the custom domain on deploy, and Cloudflare creates its DNS record and certificate. It fails on a hostname that already has a CNAME record.
- `assets` with `{ "directory": "./out/public" }`, which the `build.command` assembles from `public/` and `@tracker/ui`'s `public/`. A request that matches no file goes to the Worker, which serves the stylesheet at `/assets/site.<hash>.css` and every page. Headers from `_headers` apply only to responses served from the assets, never to the Worker's, and the file itself is not served.
- Queue consumers:
  - `max_batch_size` is 1 for polls, so each poll gets its own invocation and budget. It is 1 for reads, which make one model call each, and 10 for deliveries.
  - `max_retries` is 3, the default. A message that runs out of retries without a dead letter queue is deleted.
  - A handler that throws retries the whole batch. A message the handler neither acknowledges nor retries is acknowledged when the handler returns. The entry points settle each message themselves.
- Crons run in UTC. `* * * * *` fires every minute.
- `compatibility_date` is 2026-11-17.
