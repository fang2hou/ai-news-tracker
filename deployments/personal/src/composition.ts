import { daily, weekly } from "@tracker/digest";
import type { Deployment, Entry, Route } from "@tracker/engine";
import { DEFAULT_TARGET_TIMEOUT_MS, models } from "@tracker/llm";
import type { LlmTarget, RoleTargets } from "@tracker/llm";
import { pack } from "@tracker/locale";
import { discord } from "@tracker/output-discord";
import { changelog, github, page } from "@tracker/source-changelog";
import { hn } from "@tracker/source-hn";
import { submissions } from "@tracker/source-submissions";

// The owner's personal deployment: Simplified Chinese, on Cloudflare. The watch list, the
// thresholds are the predecessor's personal seed (the deleted predecessor repository,
// tools/local/seed.ts and the defaults it relies on); the model chain is this deployment's own.

// The routes' shared pacing: the predecessor's `delivery.min_interval_minutes`.
const PACE_MINUTES = 10;
export const CHANGELOG_HOURS = 24;
export const changelogDeadline: NonNullable<Route["deadline"]> = (entry) => {
  if (entry.tags.includes("chatgpt") && !entry.tags.includes("desktop-app")) return 0;
  return Math.min(entry.firstSeenAt, entry.publishedAt ?? Infinity) + CHANGELOG_HOURS * 3_600_000;
};

export const SITE_ORIGIN = "https://ai-news-tracker.fang2hou.com";

// The secrets, by name. Their values live only in the platform.
export const SECRETS = {
  news: "DISCORD_NEWS_WEBHOOK",
  maintainer: "DISCORD_MAINTAINER_WEBHOOK",
  github: "GITHUB_TOKEN",
  submissionsPassphrase: "SUBMISSIONS_PASSPHRASE",
  submissionsMcpToken: "SUBMISSIONS_MCP_TOKEN",
} as const;

// Each target has its own time limit, so the whole chain takes at most 120 s + 240 s. DeepSeek's
// reasoning is slow and its limit is the longer one.
const DEEPSEEK_TIMEOUT_MS = 240_000;

// DeepSeek misbehaves with reasoning off, so its target always sends an effort and never "off".
const CHAIN = [
  { provider: "commandcode", model: "z-ai/glm-5.3-flash" },
  {
    provider: "commandcode",
    model: "deepseek/deepseek-v4.1-flash",
    body: { reasoning_effort: "high" },
    timeoutMs: DEEPSEEK_TIMEOUT_MS,
  },
] as const;

export const MODELS: RoleTargets = { deep: CHAIN, fast: CHAIN };

// A digest is one long answer over a whole window's readings, so each target of the same chain
// gets twice its reading limit: at most 240 s + 480 s.
const DIGEST_CHAIN = CHAIN.map((target: LlmTarget): LlmTarget => ({
  ...target,
  timeoutMs: 2 * (target.timeoutMs ?? DEFAULT_TARGET_TIMEOUT_MS),
}));
export const DIGEST_MODELS: RoleTargets = { deep: DIGEST_CHAIN, fast: DIGEST_CHAIN };

// The weekly's calls reason over a whole week, and its primary's answers spread around the doubled
// reading limit, so the primary gets 360 s. The fallback keeps its 480 s, which the step's deadline
// cuts to what is left of it.
const WEEKLY_PRIMARY_TIMEOUT_MS = 360_000;
const WEEKLY_CHAIN = DIGEST_CHAIN.map((target, index): LlmTarget =>
  index === 0 ? { ...target, timeoutMs: WEEKLY_PRIMARY_TIMEOUT_MS } : target,
);
export const WEEKLY_MODELS: RoleTargets = { deep: WEEKLY_CHAIN, fast: WEEKLY_CHAIN };

// A queue consumer may run 15 minutes. A read may run the whole chain twice: the changelog source
// asks again when the first answer finds nothing to report, so the read lease holds two chains
// (12 minutes) and a minute to settle. A digest runs its chain once (12 minutes); its lease adds
// a minute for gathering the window and a minute to settle, and ends a minute before the limit.
export const ENGINE = { readLeaseMs: 13 * 60_000, issueLeaseMs: 14 * 60_000 } as const;

// The morning brief covers the day up to 07:30 in Tokyo and comes out at 08:00. Past noon it is
// old news, and is not sent.
export const DAILY = { closesAt: "07:30", publishAfterMinutes: 30, staleAfterHours: 4 } as const;

// The weekly report covers Monday 07:30 to Monday 07:30 in Tokyo. It is written from 08:00, the
// hour the morning brief is also due, one step per lease, and comes out at 09:00 or as soon as it is
// written. It lives on the site only. A week the deployment missed until Tuesday morning is left.
export const WEEKLY = {
  weekday: 1,
  closesAt: "07:30",
  writeAfterMinutes: 30,
  publishAfterMinutes: 90,
  staleAfterHours: 24,
} as const;

// The tools the readers use every day: the weekly report always tells their breaking releases.
// OpenAI's desktop changelog, watched as Codex, also lists the ChatGPT apps, which are not Codex.
export function primaryTool(entry: Entry): string | undefined {
  if (entry.source !== "changelog") return undefined;
  if (entry.tags.includes("claude-code")) return "Claude Code";
  if (entry.tags.includes("chatgpt") && entry.title.startsWith("Codex")) return "Codex";
  return undefined;
}

// Each source's own public mark, served from `public/assets/icons/`.
export const ICONS = {
  claude: "/assets/icons/claude.png",
  openai: "/assets/icons/openai.png",
  antigravity: "/assets/icons/ag-apple-touch-icon.png",
  ohMyPi: "/assets/icons/ohmypi.png",
  orca: "/assets/icons/orca-crop.png",
  rex: "/assets/icons/rex.png",
  pi: "/assets/icons/pi.png",
  openCode: "/assets/icons/opencode.png",
  cursor: "/assets/icons/cursor.png",
  hackerNews: "/assets/icons/ycombinator.png",
} as const;

export const WATCH = [
  page("claude-code", {
    label: "Claude Code",
    pageUrl: "https://code.claude.com/docs/en/changelog",
    fetchUrl: "https://code.claude.com/docs/en/changelog.md",
    icon: ICONS.claude,
  }),
  page("chatgpt", {
    label: "Codex",
    pageUrl: "https://learn.chatgpt.com/docs/changelog",
    parser: "openai-desktop",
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
  page("rex", {
    label: "Rex Terminal",
    pageUrl: "https://www.superlogical.com/rex/changelog",
    parser: "rex",
    icon: ICONS.rex,
  }),
  page("rex-ios", {
    label: "Rex iOS",
    pageUrl: "https://www.superlogical.com/rex/changelog",
    parser: "rex-ios",
    icon: ICONS.rex,
  }),
  github("anomalyco/opencode", { label: "OpenCode", tagPrefix: "v", icon: ICONS.openCode }),
  page("cursor", {
    label: "Cursor",
    pageUrl: "https://cursor.com/changelog",
    fetchUrl: "https://cursor.com/changelog/rss.xml",
    parser: "cursor",
    icon: ICONS.cursor,
  }),
];

/**
 * The deployment. Only the model client differs between the Worker, the offline test and the
 * local run: given one, the sources and the digests all use it. The platform and the secrets
 * come from where it runs.
 */
export function composition(llm?: Deployment["llm"]): Deployment {
  return {
    locale: pack("zh-CN"),
    siteOrigin: SITE_ORIGIN,
    timeZone: "Asia/Tokyo",
    llm: llm ?? models(MODELS),
    sources: [
      changelog({
        watch: WATCH,
        pollEveryMinutes: 30,
        freshHours: 168,
        minRevisionChars: 200,
        dateWindowDays: 14,
        githubTokenSecret: SECRETS.github,
      }),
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
    digests: [
      daily({ to: "news", ...DAILY, llm: llm ?? models(DIGEST_MODELS) }),
      weekly({ ...WEEKLY, primary: primaryTool, llm: llm ?? models(WEEKLY_MODELS) }),
    ],
    routes: [
      {
        from: "changelog",
        to: "news",
        minTier: 1,
        paceMinutes: PACE_MINUTES,
        expiresAfterHours: CHANGELOG_HOURS,
        deadline: changelogDeadline,
      },
      // `delivery.expiry_hours.hn`, and the destination's `min_tier`.
      {
        from: "hn",
        to: "news",
        minTier: 1,
        paceMinutes: PACE_MINUTES,
        expiresAfterHours: 6,
      },
      // `delivery.expiry_hours.submission`. Every tier, so a submission published anyway is sent
      // too.
      {
        from: "submissions",
        to: "news",
        minTier: 1,
        paceMinutes: PACE_MINUTES,
        expiresAfterHours: 24,
      },
    ],
    maintainer: discord({ webhookSecret: SECRETS.maintainer }),
  };
}
