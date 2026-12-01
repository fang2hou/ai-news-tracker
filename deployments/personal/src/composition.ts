import type { Deployment } from "@tracker/engine";
import { models } from "@tracker/llm";
import type { RoleTargets } from "@tracker/llm";
import { pack } from "@tracker/locale";
import { discord } from "@tracker/output-discord";
import { changelog, github, page } from "@tracker/source-changelog";

// The owner's personal deployment: Simplified Chinese, on Cloudflare. The watch list, the
// thresholds and the model targets are the predecessor's personal seed
// (fang2hou/ai-news-tracker, tools/local/seed.ts and the defaults it relies on).

export const SITE_ORIGIN = "https://ai-news-tracker-next-dev.fang2hou.workers.dev";

// The secrets, by name. Their values live only in the platform.
export const SECRETS = {
  news: "DISCORD_NEWS_WEBHOOK",
  maintainer: "DISCORD_MAINTAINER_WEBHOOK",
  github: "GITHUB_TOKEN",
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

export const WATCH = [
  page("claude-code", {
    label: "Claude Code",
    pageUrl: "https://code.claude.com/docs/en/changelog",
    fetchUrl: "https://code.claude.com/docs/en/changelog.md",
  }),
  page("chatgpt", {
    label: "ChatGPT & Codex",
    pageUrl: "https://learn.chatgpt.com/docs/changelog",
    parser: "openai",
  }),
  page("antigravity", {
    label: "Antigravity",
    pageUrl: "https://antigravity.google/docs/changelog",
    fetchUrl: "https://antigravity.google/docs/changelog.md",
    surfaces: ["Antigravity App", "Antigravity CLI"],
  }),
  github("can1357/oh-my-pi"),
  github("stablyai/orca"),
  github("earendil-works/pi"),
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
    ],
    outputs: { news: discord({ webhookSecret: SECRETS.news }) },
    routes: [
      {
        from: "changelog",
        to: "news",
        minTier: 1,
        paceMinutes: 10,
        quiet: { start: "23:00", end: "07:00", timeZone: "Asia/Tokyo" },
        expiresAfterHours: 168,
        dryRun: true,
      },
    ],
    maintainer: discord({ webhookSecret: SECRETS.maintainer }),
  };
}
