# AI News Tracker Next

AI News Tracker Next turns scattered signals (tool changelogs, GitHub projects, Hacker News) into a judged feed: what happened, why it is worth an engineer's time, and where the original is. It publishes to a reader site and to notification channels. It restructures [AI News Tracker](https://github.com/fang2hou/ai-news-tracker), which keeps running unchanged beside it.

- Each source owns its path from collection to judgment in one package.
- Outputs and routes are independent, so one source or channel cannot hold up another.
- Core code never names a platform; a short composition file picks the locale, platform, sources, outputs and routes.

The design is in [ARCHITECTURE.md](ARCHITECTURE.md), and the conventions for changing it in [AGENTS.md](AGENTS.md).

## Commands

| Command | Does |
| --- | --- |
| `mise install && pnpm install` | Set up the toolchain and dependencies. |
| `mise run check` | Format check, lint, import boundaries, typecheck (the Worker entry against the official Workers types too). |
| `mise run test` | All tests, offline. `mise run test deployments/personal` runs one package. |
| `mise run fix` | Apply lint fixes and format. |
| `mise run serve` | Serve the personal deployment's reader site at <http://127.0.0.1:8787/> (`PORT` changes the port). It runs the pipeline once over saved pages and GitHub answers with an offline model, on the in-memory platform: no account, no network, no secrets. |

## Deployments

| Deployment | Platform | Runbook |
| --- | --- | --- |
| `personal` | Cloudflare Workers, D1, R2, Queues | [deployments/personal/README.md](deployments/personal/README.md) |
