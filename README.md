<div align="center">

# AI News Tracker Next

A judged feed of AI tooling news for engineers, published to a reader site and chat channels.

[Quick Start](#-quick-start) | [Features](#-features) | [Development](#-development)

</div>

AI News Tracker Next turns scattered signals (tool changelogs, GitHub projects, Hacker News, reader submissions) into a judged feed: what happened, why it is worth an engineer's time, and where the original is. It restructures and replaces [AI News Tracker](https://github.com/fang2hou/ai-news-tracker).

## 🚀 Quick Start

The reader site runs locally with no account, no network and no secrets. It requires [mise](https://mise.jdx.dev/).

```bash
mise install
pnpm install
mise run serve
```

The server starts at <http://127.0.0.1:8787/> with demo content in Japanese. Stop it with Ctrl-C.

| Variable | Effect |
| --- | --- |
| `LOCALE` | Language of the demo content: `ja` (default), `zh-CN` or `en`. |
| `SEED=offline` | Run the pipeline over the saved fixtures with the offline model instead of serving demo content. |
| `PORT` | Port to listen on (default `8787`). |

## ✨ Features

### `1` Sources

Each source watches one kind of upstream and owns its path from collection to judgment: changelog pages and GitHub releases, the Hacker News front page with its trend board, and reader submissions through a form or an MCP endpoint.

### `2` Explainable verdicts

A model reads each entry, and the source's rule decides whether to discard it, list it on the timeline, or notify at a tier. The engine stores the rule, its version and its exact inputs, so every decision can be explained and judged again.

### `3` Reader site

Timeline, entry and status pages render on the server and work without JavaScript, alongside any page a source mounts. The site can also run under a path prefix.

### `4` Notification channels

Outputs deliver to Discord and Slack. Each route from a source to a channel sets its own tier floor, pacing, quiet hours and expiry, so one busy source never delays another.

### `5` Platform-neutral core

Core code never names a platform. A deployment is a short composition file that picks the locale, platform, sources, outputs and routes. The `personal` deployment runs on Cloudflare Workers with D1, R2 and Queues.

## 🛠️ Development

Runtime versions are pinned in `mise.toml`.

```bash
mise install && pnpm install
mise run check
mise run test
```

`mise run check` runs the format check, lint, import boundaries and typecheck; `mise run test` runs every test offline. See [DEVELOPMENT.md](DEVELOPMENT.md) for the workflow, [CONTRIBUTING.md](CONTRIBUTING.md) for pull requests, and [ARCHITECTURE.md](ARCHITECTURE.md) for the design.

<details>
<summary>Deployments</summary>

| Deployment | Platform | Runbook |
| --- | --- | --- |
| `personal` | Cloudflare Workers, D1, R2, Queues | [deployments/personal/README.md](deployments/personal/README.md) |

</details>

## 📄 License

[MIT](LICENSE)
