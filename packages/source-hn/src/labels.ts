import type { LocaleId } from "@tracker/engine";
import type { SparklineText } from "@tracker/ui";

import type { Relevance } from "./config.ts";

export const STANCES = ["for", "against", "context"] as const;
export type Stance = (typeof STANCES)[number];

// Reader-facing terms only this source uses live with the source, not in the shared catalog. The
// record type makes a missing locale or stance a type error.
export const STANCE_LABELS: Readonly<Record<LocaleId, Readonly<Record<Stance, string>>>> = {
  en: { for: "For", against: "Against", context: "Context" },
  ja: { for: "賛成", against: "反対", context: "補足" },
  "zh-CN": { for: "支持", against: "反对", context: "补充" },
};

export function stanceLabel(locale: LocaleId, stance: Stance): string {
  return STANCE_LABELS[locale][stance];
}

export type TrendColumn =
  | "rank"
  | "story"
  | "points"
  | "comments"
  | "heat"
  | "relevance"
  | "qualified"
  | "timeline"
  | "notification";

export type TimelineState = "listed" | "reading" | "discarded" | "failed" | "none";

export type NotificationState =
  | "none"
  | "pending"
  | "sending"
  | "dryRun"
  | "posted"
  | "accepted"
  | "unknown"
  | "failed"
  | "expired"
  | "skipped";

// The reasons the engine records on a skipped delivery that this page explains.
export const SKIP_REASONS = ["below_tier"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export interface TrendLabels {
  readonly nav: string;
  readonly title: string;
  readonly lede: string;
  // `{time}` is replaced by the board's time.
  readonly updated: string;
  readonly stale: string;
  readonly empty: string;
  readonly caption: string;
  readonly columns: Readonly<Record<TrendColumn, string>>;
  readonly discussion: string;
  readonly relevance: Readonly<Record<Relevance | "unjudged", string>>;
  readonly qualified: { readonly yes: string; readonly no: string };
  readonly timeline: Readonly<Record<TimelineState, string>>;
  // `skipped` holds `{reason}`.
  readonly notification: Readonly<Record<NotificationState, string>>;
  // Why a delivery was skipped. A code not listed here is shown as it is.
  readonly skipReasons: Readonly<Record<SkipReason, string>>;
  readonly errorCode: string;
  // The heat line's text alternative: `{first}` and `{latest}` are heat scores.
  readonly line: SparklineText;
  // The list of published stories that have left the front page.
  readonly left: { readonly title: string; readonly lede: string; readonly caption: string };
}

// The trend page's text. The record type makes a missing locale or key a type error.
export const TREND_LABELS: Readonly<Record<LocaleId, TrendLabels>> = {
  en: {
    nav: "HN trend",
    title: "Hacker News trend",
    lede: "What is on the Hacker News front page right now, how hot each story is, and what the tracker did with it.",
    updated: "Front page as of {time}.",
    stale:
      "This board is from {time}, more than two poll intervals ago, so it may no longer match the front page.",
    empty: "No poll has finished yet. The board appears here after the first one.",
    caption: "Hacker News front-page stories by rank",
    columns: {
      rank: "Rank",
      story: "Story",
      points: "Points",
      comments: "Comments",
      heat: "Heat",
      relevance: "Relevance",
      qualified: "Qualified",
      timeline: "Timeline",
      notification: "Notification",
    },
    discussion: "Discussion",
    relevance: {
      core: "Core",
      adjacent: "Adjacent",
      unrelated: "Unrelated",
      unjudged: "Not judged",
    },
    qualified: { yes: "Qualified", no: "Not yet" },
    timeline: {
      listed: "On the timeline",
      reading: "Being read",
      discarded: "Read, not listed",
      failed: "Reading failed",
      none: "Not listed",
    },
    notification: {
      none: "Not planned",
      pending: "Planned",
      sending: "Sending",
      dryRun: "Dry run, not posted",
      posted: "Posted",
      accepted: "Accepted, not confirmed as posted",
      unknown: "Outcome unknown",
      failed: "Failed",
      expired: "Expired unsent",
      skipped: "Skipped: {reason}",
    },
    skipReasons: { below_tier: "below the route's minimum tier" },
    errorCode: "Error code",
    line: {
      rising: "Heat rising from {first} to {latest}",
      steady: "Heat steady, from {first} to {latest}",
      falling: "Heat falling from {first} to {latest}",
      single: "Heat {latest}, one reading so far",
      empty: "No heat history yet",
    },
    left: {
      title: "Left the front page",
      lede: "Stories on the timeline that have since left the front page, and how their heat moved.",
      caption: "Timeline stories that have left the Hacker News front page",
    },
  },
  ja: {
    nav: "HNトレンド",
    title: "Hacker Newsトレンド",
    lede: "Hacker Newsのトップページにいま並んでいる記事と、その盛り上がり、トラッカーがそれぞれをどう扱ったかをまとめています。",
    updated: "{time}時点のトップページです。",
    stale:
      "このボードは{time}時点のもので、ポーリング2回分以上更新されていません。現在のトップページとは異なる可能性があります。",
    empty:
      "まだポーリングが一度も完了していません。最初のポーリングが終わると、ここにボードが表示されます。",
    caption: "Hacker Newsトップページの記事（順位順）",
    columns: {
      rank: "順位",
      story: "記事",
      points: "ポイント",
      comments: "コメント",
      heat: "熱量",
      relevance: "関連度",
      qualified: "選定",
      timeline: "タイムライン",
      notification: "通知",
    },
    discussion: "スレッド",
    relevance: { core: "中核", adjacent: "周辺", unrelated: "対象外", unjudged: "未判定" },
    qualified: { yes: "選定済み", no: "未選定" },
    timeline: {
      listed: "掲載中",
      reading: "分析中",
      discarded: "分析の結果、見送り",
      failed: "分析に失敗",
      none: "未掲載",
    },
    notification: {
      none: "予定なし",
      pending: "送信待ち",
      sending: "送信中",
      dryRun: "ドライラン（投稿なし）",
      posted: "投稿済み",
      accepted: "受付済み（投稿は未確認）",
      unknown: "結果不明",
      failed: "失敗",
      expired: "期限切れ（未送信）",
      skipped: "見送り：{reason}",
    },
    skipReasons: { below_tier: "重要度がルートの基準に届かない" },
    errorCode: "エラーコード",
    line: {
      rising: "熱量は{first}から{latest}に上昇",
      steady: "熱量は横ばい（{first}から{latest}）",
      falling: "熱量は{first}から{latest}に低下",
      single: "熱量は{latest}（記録はまだ1回分のみ）",
      empty: "熱量の推移はまだありません",
    },
    left: {
      title: "トップページから外れた記事",
      lede: "タイムラインに掲載したあと、トップページから外れた記事と、その熱量の推移です。",
      caption: "トップページから外れた掲載中の記事",
    },
  },
  "zh-CN": {
    nav: "HN 热榜",
    title: "Hacker News 热榜",
    lede: "Hacker News 首页此刻有哪些帖子、各自有多热，以及追踪器对每一条做了什么处理。",
    updated: "首页快照时间：{time}",
    stale: "这份榜单停留在 {time}，已经超过两个轮询周期没有更新，可能和当前首页对不上。",
    empty: "还没有完成过一次轮询。第一次轮询结束后，榜单会显示在这里。",
    caption: "Hacker News 首页帖子（按排名）",
    columns: {
      rank: "排名",
      story: "帖子",
      points: "得分",
      comments: "评论",
      heat: "热度",
      relevance: "相关度",
      qualified: "入选",
      timeline: "时间线",
      notification: "推送",
    },
    discussion: "讨论",
    relevance: { core: "核心", adjacent: "相关", unrelated: "无关", unjudged: "未判定" },
    qualified: { yes: "已入选", no: "未入选" },
    timeline: {
      listed: "已上时间线",
      reading: "分析中",
      discarded: "分析后未收录",
      failed: "分析失败",
      none: "未收录",
    },
    notification: {
      none: "无推送计划",
      pending: "待推送",
      sending: "推送中",
      dryRun: "演练（未实际发出）",
      posted: "已发出",
      accepted: "已提交（未确认发出）",
      unknown: "结果未知",
      failed: "推送失败",
      expired: "已过期（未推送）",
      skipped: "已跳过：{reason}",
    },
    skipReasons: { below_tier: "重要程度低于该路由的推送门槛" },
    errorCode: "错误代码",
    line: {
      rising: "热度从 {first} 升至 {latest}",
      steady: "热度基本持平，从 {first} 到 {latest}",
      falling: "热度从 {first} 降至 {latest}",
      single: "热度 {latest}，目前只有一次记录",
      empty: "暂无热度变化记录",
    },
    left: {
      title: "已离开首页的帖子",
      lede: "已上时间线、随后离开首页的帖子，以及它们的热度变化。",
      caption: "已离开 Hacker News 首页的时间线帖子",
    },
  },
};

// The filter label for this source's entries.
export const SOURCE_TITLES: Readonly<Record<LocaleId, string>> = {
  en: "Community",
  ja: "コミュニティ",
  "zh-CN": "社区",
};

export const HEAT_REASONS = ["heat.h3", "heat.h2", "heat.h1", "heat.none"] as const;
export type HeatReason = (typeof HEAT_REASONS)[number];

// The reasons that say what the rule did with the story, at most one per verdict.
export const DECISION_REASONS = [
  "push.importance",
  "push.borderline",
  "push.below_floor",
  "product_release.below_floor",
  "rubric.not_publishable",
] as const;
export type DecisionReason = (typeof DECISION_REASONS)[number];

export interface ExplainLabels {
  // The rubric's importance, from 1 to 5. Not the site's tier, which has a row of its own.
  readonly importance: string;
  // `{importance}` is the rubric's importance.
  readonly importanceValue: string;
  readonly heat: string;
  readonly heatLevels: Readonly<Record<HeatReason, string>>;
  readonly decision: string;
  readonly decisions: Readonly<Record<DecisionReason, string>>;
}

// The rows under "why this was selected" on an entry page.
export const EXPLAIN_LABELS: Readonly<Record<LocaleId, ExplainLabels>> = {
  en: {
    importance: "Editorial score",
    importanceValue: "{importance} / 5",
    heat: "Heat",
    heatLevels: {
      "heat.h3": "Very high",
      "heat.h2": "High",
      "heat.h1": "Rising",
      "heat.none": "Below the heat levels",
    },
    decision: "Decision",
    decisions: {
      "push.importance": "Its editorial score reached the bar for a notification",
      "push.borderline": "A borderline score, carried over the bar by its heat",
      "push.below_floor": "Below the bar for a notification, so on the timeline only",
      "product_release.below_floor":
        "Found as a product release but below the bar for one, so on the timeline only",
      "rubric.not_publishable": "Nothing in it worth publishing",
    },
  },
  ja: {
    importance: "内容の評価",
    importanceValue: "{importance} / 5",
    heat: "勢い",
    heatLevels: {
      "heat.h3": "非常に強い",
      "heat.h2": "強い",
      "heat.h1": "あり",
      "heat.none": "目立った勢いはない",
    },
    decision: "判断",
    decisions: {
      "push.importance": "内容の評価が通知の基準に達した",
      "push.borderline": "評価は基準すれすれだが、勢いがあるため通知",
      "push.below_floor": "通知の基準には届かず、タイムラインにのみ掲載",
      "product_release.below_floor":
        "製品リリースとして拾ったが、その基準には届かず、タイムラインにのみ掲載",
      "rubric.not_publishable": "掲載するほどの内容はないと判断",
    },
  },
  "zh-CN": {
    importance: "内容评分",
    importanceValue: "{importance} / 5",
    heat: "热度",
    heatLevels: {
      "heat.h3": "极高",
      "heat.h2": "很高",
      "heat.h1": "正在升温",
      "heat.none": "未达到热度门槛",
    },
    decision: "判定",
    decisions: {
      "push.importance": "内容评分达到推送标准",
      "push.borderline": "评分处在临界线上，凭热度获得推送",
      "push.below_floor": "未达到推送标准，只收录到时间线",
      "product_release.below_floor": "作为产品发布收录，但未达到相应标准，只收录到时间线",
      "rubric.not_publishable": "判定为没有值得收录的内容",
    },
  },
};
