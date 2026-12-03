import type { LocaleId } from "@tracker/engine";
import type { SparklineText } from "@tracker/ui";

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

export type TrendColumn = "rank" | "story" | "heat" | "qualified" | "timeline" | "notification";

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
  // The line under the title: `{count}` stories on the board, from `{time}`.
  readonly updated: string;
  readonly stale: string;
  readonly empty: string;
  readonly caption: string;
  readonly columns: Readonly<Record<TrendColumn, string>>;
  // Under a story's title, each beside its icon: `{count}` is the number. The words are read
  // out but not shown.
  readonly points: string;
  readonly comments: string;
  // Where an opened story can be read: the summary and analysis on this site, the original,
  // and the discussion.
  readonly read: {
    readonly inside: string;
    readonly original: string;
    readonly discussion: string;
  };
  // The same, as short names for the narrow layout, where the three sit in one row.
  readonly readShort: {
    readonly inside: string;
    readonly original: string;
    readonly discussion: string;
  };
  // `unrelated`: the title screen judged it off topic, so it can never qualify.
  readonly qualified: { readonly yes: string; readonly no: string; readonly unrelated: string };
  readonly timeline: Readonly<Record<TimelineState, string>>;
  // `skipped` holds `{reason}`.
  readonly notification: Readonly<Record<NotificationState, string>>;
  // Why a delivery was skipped. A code not listed here is shown as it is.
  readonly skipReasons: Readonly<Record<SkipReason, string>>;
  readonly errorCode: string;
  // The heat line's text alternative: `{first}` and `{latest}` are heat scores.
  readonly line: SparklineText;
  // The link to the rest of the board: `{count}` stories.
  readonly showAll: string;
  // The list of published stories that have left the front page.
  // `at`: when a story was first seen off the board, `{time}` a date and time.
  readonly left: { readonly title: string; readonly caption: string; readonly at: string };
}

// The trend page's text. The record type makes a missing locale or key a type error.
export const TREND_LABELS: Readonly<Record<LocaleId, TrendLabels>> = {
  en: {
    nav: "Trend",
    title: "The front page now",
    updated: "Hacker News top {count}, as of {time}.",
    stale:
      "This board is from {time}, more than two poll intervals ago, so it may no longer match the front page.",
    empty: "No poll has finished yet. The board appears here after the first one.",
    caption: "Hacker News front-page stories by rank",
    columns: {
      rank: "Rank",
      story: "Story",
      heat: "24-hour trend",
      qualified: "Bar",
      timeline: "Timeline",
      notification: "Notification",
    },
    points: "{count} points",
    comments: "{count} comments",
    read: {
      inside: "Read the summary and analysis",
      original: "Read the source",
      discussion: "Open the discussion",
    },
    readShort: { inside: "Summary", original: "Source", discussion: "Discussion" },
    qualified: { yes: "Reached", no: "Watching", unrelated: "Off topic" },
    timeline: {
      listed: "Listed",
      reading: "Reading",
      discarded: "Passed over",
      failed: "Reading failed",
      none: "—",
    },
    notification: {
      none: "—",
      pending: "Waiting",
      sending: "Sending",
      dryRun: "Dry run",
      posted: "Sent",
      accepted: "Accepted",
      unknown: "Unknown",
      failed: "Failed",
      expired: "Expired",
      skipped: "{reason}",
    },
    skipReasons: { below_tier: "Below the bar" },
    errorCode: "Error code",
    line: {
      rising: "Momentum rising from {first} to {latest}",
      steady: "Momentum steady, from {first} to {latest}",
      falling: "Momentum falling from {first} to {latest}",
      single: "Momentum {latest}, one reading so far",
      empty: "No momentum history yet",
    },
    showAll: "See the other {count}",
    left: {
      title: "Off the front page",
      caption: "Timeline stories that have left the Hacker News front page",
      at: "Left {time}",
    },
  },
  ja: {
    nav: "トレンド",
    title: "いまのフロントページ",
    updated: "Hacker News 上位 {count} 件。{time}のデータです。",
    stale:
      "このデータは{time}のもので、ポーリング2回分以上更新されていません。現在のフロントページとは異なる可能性があります。",
    empty:
      "まだポーリングが一度も完了していません。最初のポーリングが終わると、ここに表示されます。",
    caption: "Hacker News フロントページの話題（順位順）",
    columns: {
      rank: "順位",
      story: "話題",
      heat: "24時間の推移",
      qualified: "基準",
      timeline: "タイムライン",
      notification: "通知",
    },
    points: "{count} ポイント",
    comments: "{count} コメント",
    read: { inside: "要約・分析を読む", original: "原文を読む", discussion: "議論を見る" },
    readShort: { inside: "要約・分析", original: "原文", discussion: "議論" },
    qualified: { yes: "到達", no: "観測中", unrelated: "対象外" },
    timeline: {
      listed: "掲載",
      reading: "分析中",
      discarded: "見送り",
      failed: "分析失敗",
      none: "—",
    },
    notification: {
      none: "—",
      pending: "送信待ち",
      sending: "送信中",
      dryRun: "試験運用",
      posted: "送信済み",
      accepted: "受付済み",
      unknown: "結果不明",
      failed: "失敗",
      expired: "期限切れ",
      skipped: "{reason}",
    },
    skipReasons: { below_tier: "基準未満" },
    errorCode: "エラーコード",
    line: {
      rising: "勢いは{first}から{latest}に上昇",
      steady: "勢いは横ばい（{first}から{latest}）",
      falling: "勢いは{first}から{latest}に低下",
      single: "勢いは{latest}（記録は1回分のみ）",
      empty: "勢いの推移はまだありません",
    },
    showAll: "残り {count} 件を見る",
    left: {
      title: "フロントページを離れた話題",
      caption: "フロントページを離れた掲載中の話題",
      at: "{time} に圏外",
    },
  },
  "zh-CN": {
    nav: "热榜",
    title: "此刻的首页",
    updated: "Hacker News 前 {count} 条，数据更新于{time}。",
    stale: "这份榜单停留在 {time}，已经超过两个轮询周期没有更新，可能和当前首页对不上。",
    empty: "还没有完成过一次轮询。第一次轮询结束后，榜单会显示在这里。",
    caption: "Hacker News 首页帖子（按排名）",
    columns: {
      rank: "排名",
      story: "话题",
      heat: "24 小时走势",
      qualified: "门槛",
      timeline: "时间线",
      notification: "推送",
    },
    points: "{count} 分",
    comments: "{count} 条评论",
    read: { inside: "阅读摘要与分析", original: "阅读原文", discussion: "查看讨论" },
    readShort: { inside: "摘要与分析", original: "原文", discussion: "讨论" },
    qualified: { yes: "达到", no: "观察中", unrelated: "无关" },
    timeline: {
      listed: "已收录",
      reading: "分析中",
      discarded: "未收录",
      failed: "分析失败",
      none: "—",
    },
    notification: {
      none: "—",
      pending: "待推送",
      sending: "推送中",
      dryRun: "演练",
      posted: "已推送",
      accepted: "已提交",
      unknown: "结果未知",
      failed: "推送失败",
      expired: "已过期",
      skipped: "{reason}",
    },
    skipReasons: { below_tier: "未达标准" },
    errorCode: "错误代码",
    line: {
      rising: "热度从 {first} 升至 {latest}",
      steady: "热度基本持平，从 {first} 到 {latest}",
      falling: "热度从 {first} 降至 {latest}",
      single: "热度 {latest}，目前只有一次记录",
      empty: "暂无热度变化记录",
    },
    showAll: "查看其余 {count} 条",
    left: {
      title: "已离开首页的话题",
      caption: "已离开 Hacker News 首页的时间线帖子",
      at: "{time} 跌出首页",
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
  "rubric.low_fit",
  "rubric.low_impact",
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
      "rubric.low_fit": "Too far from what the readers follow to publish",
      "rubric.low_impact": "Relevant to the readers, but too little to act on to publish",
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
      "rubric.low_fit": "読者の関心領域から遠いため、掲載を見送り",
      "rubric.low_impact": "読者の関心には沿うが、実務への影響が小さいため、掲載を見送り",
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
      "rubric.low_fit": "与读者关注的领域相距较远，不予收录",
      "rubric.low_impact": "与读者关注的领域相关，但对实际工作影响有限，不予收录",
    },
  },
};
