import type { RubricDimension } from "@tracker/editorial";
import type { LocaleId } from "@tracker/engine";

import type { McpTool } from "./actions/mcp.ts";

// Reader-facing terms only this source uses. The record types make a missing locale or key a
// type error.

// The filter label for submitted entries.
export const SOURCE_TITLES: Readonly<Record<LocaleId, string>> = {
  en: "Submissions",
  ja: "投稿",
  "zh-CN": "投稿",
};

// The rubric's dimensions as a reader reads them, on the review card and the entry page.
export const DIMENSION_LABELS: Readonly<
  Record<LocaleId, Readonly<Record<RubricDimension, string>>>
> = {
  en: {
    fit: "Topic fit",
    impact: "Impact on development",
    substance: "Substance",
    evidence: "Evidence",
  },
  ja: {
    fit: "テーマとの関連",
    impact: "開発への影響",
    substance: "内容の濃さ",
    evidence: "根拠の確かさ",
  },
  "zh-CN": {
    fit: "主题相关度",
    impact: "对开发的影响",
    substance: "内容深度",
    evidence: "依据可靠性",
  },
};

export interface ExplainLabels {
  // `{score}` is the dimension's score from 0 to 3, `{why}` the reading's sentence for it.
  readonly dimension: string;
  readonly importance: string;
  // `{importance}` is the importance derived from the scores, from 1 to 5.
  readonly importanceValue: string;
}

// The rows under "why this was selected" on an entry page. The rubric's importance is not called
// importance there, because the site's tier row already uses that word.
export const EXPLAIN_LABELS: Readonly<Record<LocaleId, ExplainLabels>> = {
  en: {
    dimension: "{score} / 3 · {why}",
    importance: "Editorial score",
    importanceValue: "{importance} / 5",
  },
  ja: {
    dimension: "{score} / 3・{why}",
    importance: "内容の評価",
    importanceValue: "{importance} / 5",
  },
  "zh-CN": {
    dimension: "{score} / 3 · {why}",
    importance: "内容评分",
    importanceValue: "{importance} / 5",
  },
};

export function fill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/gu, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}

export type FormErrorCode = "url" | "passphrase" | "unavailable";
export type StatusCode = "pending" | "published" | "declined";
export type CardReason = RubricDimension | "nothing" | "failed" | "passed" | "promoted";

export interface PageLabels {
  readonly nav: string;
  readonly title: string;
  readonly url: string;
  readonly urlPlaceholder: string;
  readonly note: string;
  readonly notePlaceholder: string;
  readonly passphrase: string;
  readonly submit: string;
  readonly criteriaTitle: string;
  readonly criteria: readonly string[];
  readonly recentTitle: string;
  readonly status: Readonly<Record<StatusCode, string>>;
  readonly waitingStatus: string;
  readonly cardTitle: Readonly<Record<"published" | "declined", string>>;
  // The one line a card shows for a submission not judged yet.
  readonly waiting: string;
  readonly reading: string;
  // The one line under a card's title.
  readonly reasons: Readonly<Record<CardReason, string>>;
  readonly importance: string;
  // `{importance}` is the importance derived from the scores, from 1 to 5.
  readonly importanceValue: string;
  // `{min}` is the importance a submission needs to be published.
  readonly bar: string;
  readonly force: string;
  readonly sessionExpired: string;
  readonly errors: Readonly<Record<FormErrorCode, string>>;
  readonly mcp: {
    readonly title: string;
    readonly lede: string;
    readonly copy: string;
    // What the copy button reads for a moment after copying.
    readonly copied: string;
    readonly tools: string;
    readonly toolText: Readonly<Record<McpTool, string>>;
  };
}

// The submission page. The Japanese is the design's own (07 投稿); the other locales are written
// for their readers, not translated word for word.
export const PAGE_LABELS: Readonly<Record<LocaleId, PageLabels>> = {
  ja: {
    nav: "投稿",
    title: "気になる記事を投稿する",
    url: "URL",
    urlPlaceholder: "https://",
    note: "補足（任意）",
    notePlaceholder: "読んでほしい理由や、本文の抜粋があれば書いてください",
    passphrase: "合言葉",
    submit: "AI に確認を依頼",
    criteriaTitle: "掲載の基準",
    criteria: [
      "AI を使った開発に役立つ、一次情報であること",
      "根拠のある技術的な内容であること",
      "個人的な愚痴や、裏づけのない意見は見送ります",
    ],
    recentTitle: "最近の投稿",
    status: { pending: "審査中", published: "掲載", declined: "見送り" },
    waitingStatus: "審査待ち",
    cardTitle: { published: "掲載の理由", declined: "見送りの理由" },
    waiting: "審査を待っています。",
    reading: "審査しています。",
    reasons: {
      fit: "AI 開発との関連が薄いと判断しました。",
      impact: "開発への影響が小さいと判断しました。",
      substance: "内容が薄いと判断しました。",
      evidence: "根拠が乏しいと判断しました。",
      nothing: "ページを読み取れませんでした。",
      failed: "審査を完了できませんでした。",
      passed: "掲載の目安を満たしました。",
      promoted: "目安には届きませんでしたが、配信しました。",
    },
    importance: "重要度",
    importanceValue: "{importance} / 5",
    bar: "掲載の目安は {min} 以上",
    force: "やはり配信したい",
    sessionExpired:
      "サインイン状態を確認できません。未送信の内容を控えてから再読み込みし、もう一度サインインしてください。",
    errors: {
      url: "公開されているページの URL を入力してください",
      passphrase: "合言葉が違います",
      unavailable: "いまは投稿を受け付けていません",
    },
    mcp: {
      title: "MCP から投稿する",
      lede: "エディタやエージェントから、会話の流れのまま投稿できます。",
      copy: "設定をコピー",
      copied: "コピーしました",
      tools: "使えるツール",
      toolText: {
        submit_item: "記事を投稿する",
        list_submissions: "自分の投稿を確認する",
        get_submission: "審査の結果を見る",
        force_publish: "見送られた投稿を配信する",
      },
    },
  },
  "zh-CN": {
    nav: "投稿",
    title: "投稿你感兴趣的文章",
    url: "链接",
    urlPlaceholder: "https://",
    note: "补充说明（选填）",
    notePlaceholder: "写下推荐理由，或摘录一段正文",
    passphrase: "投稿口令",
    submit: "交给 AI 审核",
    criteriaTitle: "收录标准",
    criteria: [
      "对用 AI 做开发有帮助的一手信息",
      "有依据的技术内容",
      "个人吐槽和缺乏依据的观点不予收录",
    ],
    recentTitle: "最近投稿",
    status: { pending: "审核中", published: "已收录", declined: "未收录" },
    waitingStatus: "等待审核",
    cardTitle: { published: "收录的原因", declined: "未收录的原因" },
    waiting: "等待审核。",
    reading: "正在审核。",
    reasons: {
      fit: "判断与 AI 开发关系不大。",
      impact: "判断对开发的影响较小。",
      substance: "判断内容不够充实。",
      evidence: "判断依据不足。",
      nothing: "无法读取页面内容。",
      failed: "未能完成审核。",
      passed: "达到了收录标准。",
      promoted: "未达到收录标准，但已决定推送。",
    },
    importance: "重要度",
    importanceValue: "{importance} / 5",
    bar: "收录门槛：{min} 及以上",
    force: "还是要推送",
    sessionExpired: "无法确认登录状态。请先复制未提交的内容，再重新加载页面并登录。",
    errors: {
      url: "请输入可公开访问的网页链接",
      passphrase: "投稿口令不正确",
      unavailable: "暂时无法投稿",
    },
    mcp: {
      title: "通过 MCP 投稿",
      lede: "在编辑器或智能体里，不用离开对话就能投稿。",
      copy: "复制配置",
      copied: "已复制",
      tools: "可用的工具",
      toolText: {
        submit_item: "投稿文章",
        list_submissions: "查看自己的投稿",
        get_submission: "查看审核结果",
        force_publish: "推送未收录的投稿",
      },
    },
  },
  en: {
    nav: "Submit",
    title: "Submit an article worth reading",
    url: "URL",
    urlPlaceholder: "https://",
    note: "Note (optional)",
    notePlaceholder: "Why it's worth reading, or an excerpt from it",
    passphrase: "Passphrase",
    submit: "Ask AI to review",
    criteriaTitle: "What gets published",
    criteria: [
      "First-hand information that helps with AI-assisted development",
      "Technical content backed by evidence",
      "Personal rants and unsupported opinions are declined",
    ],
    recentTitle: "Recent submissions",
    status: { pending: "In review", published: "Published", declined: "Declined" },
    waitingStatus: "Waiting",
    cardTitle: { published: "Why it was published", declined: "Why it was declined" },
    waiting: "Waiting for review.",
    reading: "Review in progress.",
    reasons: {
      fit: "Judged to have little to do with AI development.",
      impact: "Judged to change little for development work.",
      substance: "Judged to have little substance.",
      evidence: "Judged to be thinly supported.",
      nothing: "The page could not be read.",
      failed: "The review could not be completed.",
      passed: "It met the bar for publishing.",
      promoted: "Below the bar, but sent anyway.",
    },
    importance: "Importance",
    importanceValue: "{importance} / 5",
    bar: "Published from {min}",
    force: "Send it anyway",
    sessionExpired:
      "Your sign-in could not be confirmed. Copy your unsent content before reloading and signing in again.",
    errors: {
      url: "Enter the URL of a public page",
      passphrase: "Wrong passphrase",
      unavailable: "Submissions are closed for now",
    },
    mcp: {
      title: "Submit over MCP",
      lede: "Submit from your editor or agent without leaving the conversation.",
      copy: "Copy config",
      copied: "Copied",
      tools: "Tools you can use",
      toolText: {
        submit_item: "Submit an article",
        list_submissions: "Check your submissions",
        get_submission: "See how one was judged",
        force_publish: "Send a declined submission",
      },
    },
  },
};

export const PAGE_NAV: Readonly<Record<LocaleId, string>> = {
  ja: PAGE_LABELS.ja.nav,
  "zh-CN": PAGE_LABELS["zh-CN"].nav,
  en: PAGE_LABELS.en.nav,
};
