import type { Deployment } from "@tracker/engine";
import { models } from "@tracker/llm";
import type { RoleTargets } from "@tracker/llm";
import { pack } from "@tracker/locale";
import { discord } from "@tracker/output-discord";
import { changelog, github, page } from "@tracker/source-changelog";
import { hn } from "@tracker/source-hn";
import { submissions } from "@tracker/source-submissions";

// The owner's personal deployment: Simplified Chinese, on Cloudflare. The watch list, the
// thresholds and the model targets are the predecessor's personal seed
// (fang2hou/ai-news-tracker, tools/local/seed.ts and the defaults it relies on).

// The routes' shared delivery policy: the predecessor's `delivery.min_interval_minutes` and
// `delivery.quiet_hours`.
const PACE_MINUTES = 10;
const QUIET = { start: "23:00", end: "07:00", timeZone: "Asia/Tokyo" } as const;

export const SITE_ORIGIN = "https://ai-news-tracker-next-dev.fang2hou.workers.dev";

// The secrets, by name. Their values live only in the platform.
export const SECRETS = {
  news: "DISCORD_NEWS_WEBHOOK",
  maintainer: "DISCORD_MAINTAINER_WEBHOOK",
  github: "GITHUB_TOKEN",
  submissionsPassphrase: "SUBMISSIONS_PASSPHRASE",
  submissionsMcpToken: "SUBMISSIONS_MCP_TOKEN",
} as const;

export const MODELS: RoleTargets = {
  deep: [
    { provider: "commandcode", model: "deepseek/deepseek-v4.1-flash" },
    { provider: "commandcode-anthropic", model: "claude-haiku-5-5" },
  ],
  fast: [
    { provider: "commandcode", model: "deepseek/deepseek-v4.1-flash" },
    { provider: "commandcode-anthropic", model: "claude-haiku-5-5" },
  ],
};

// Each source's own public mark, served from `public/assets/icons/`.
export const ICONS = {
  claude: "/assets/icons/claude.svg",
  openai: "/assets/icons/openai.png",
  antigravity: "/assets/icons/ag-apple-touch-icon.png",
  ohMyPi: "/assets/icons/ohmypi.png",
  orca: "/assets/icons/orca-crop.png",
  pi: "/assets/icons/pi.png",
  hackerNews: "/assets/icons/ycombinator.svg",
} as const;

export const WATCH = [
  page("claude-code", {
    label: "Claude Code",
    pageUrl: "https://code.claude.com/docs/en/changelog",
    fetchUrl: "https://code.claude.com/docs/en/changelog.md",
    icon: ICONS.claude,
  }),
  page("chatgpt", {
    label: "ChatGPT & Codex",
    pageUrl: "https://learn.chatgpt.com/docs/changelog",
    parser: "openai",
    icon: ICONS.openai,
  }),
  page("antigravity", {
    label: "Antigravity",
    pageUrl: "https://antigravity.google/docs/changelog",
    fetchUrl: "https://antigravity.google/docs/changelog.md",
    surfaces: ["Antigravity App", "Antigravity CLI"],
    icon: ICONS.antigravity,
  }),
  github("can1357/oh-my-pi", { icon: ICONS.ohMyPi }),
  github("stablyai/orca", { icon: ICONS.orca }),
  github("earendil-works/pi", { icon: ICONS.pi }),
];

/**
 * The deployment. Only the model client differs between the Worker, the offline test and the
 * local run; the platform and the secrets come from where it runs.
 */
export function composition(llm: Deployment["llm"] = models(MODELS)): Deployment {
  return {
    locale: pack("zh-CN"),
    siteOrigin: SITE_ORIGIN,
    timeZone: "Asia/Tokyo",
    llm,
    sources: [
      changelog({
        watch: WATCH,
        pollEveryMinutes: 30,
        freshHours: 168,
        minRevisionChars: 200,
        dateWindowDays: 14,
        githubTokenSecret: SECRETS.github,
      }),
      // The seed's `hn-top` source: polled every 300 seconds over the top 30, with every other
      // threshold at the predecessor's default, which `hn` shares.
      hn({ pollEveryMinutes: 5, top: 30, icon: ICONS.hackerNews }),
      // The predecessor's gate (importance 3 and up) with its passphrase, and the MCP endpoint
      // behind a bearer token of its own.
      submissions({
        access: {
          passphraseSecret: SECRETS.submissionsPassphrase,
          mcpTokenSecret: SECRETS.submissionsMcpToken,
        },
      }),
    ],
    outputs: { news: discord({ webhookSecret: SECRETS.news }) },
    routes: [
      {
        from: "changelog",
        to: "news",
        minTier: 1,
        paceMinutes: PACE_MINUTES,
        quiet: QUIET,
        expiresAfterHours: 168,
        dryRun: true,
      },
      // `delivery.expiry_hours.hn`, and the destination's `min_tier`.
      {
        from: "hn",
        to: "news",
        minTier: 1,
        paceMinutes: PACE_MINUTES,
        quiet: QUIET,
        expiresAfterHours: 6,
        dryRun: true,
      },
      // `delivery.expiry_hours.submission`. Every tier, so a submission published anyway is sent
      // too.
      {
        from: "submissions",
        to: "news",
        minTier: 1,
        paceMinutes: PACE_MINUTES,
        quiet: QUIET,
        expiresAfterHours: 24,
        dryRun: true,
      },
    ],
    maintainer: discord({ webhookSecret: SECRETS.maintainer }),
  };
}
