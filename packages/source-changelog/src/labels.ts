import type { LocaleId } from "@tracker/engine";

import type { Category } from "./prompt.ts";

// Reader-facing terms only this source uses live with the source, not in the shared catalog, so
// adding a source never means editing `packages/locale`. The record type makes a missing
// locale or category a type error.
export const CATEGORY_LABELS: Readonly<Record<LocaleId, Readonly<Record<Category, string>>>> = {
  en: { breaking: "Breaking", new: "New", change: "Changed", fix: "Fixed" },
  ja: { breaking: "破壊的変更", new: "追加", change: "変更", fix: "修正" },
  "zh-CN": { breaking: "破坏性变更", new: "新增", change: "变更", fix: "修复" },
};

// The mark outputs show before each category's heading. The same in every locale.
export const CATEGORY_MARKS: Readonly<Record<Category, string>> = {
  breaking: "⚠️",
  new: "✨",
  change: "🔄",
  fix: "🔧",
};

// The heading above a release's points.
export const POINTS_TITLES: Readonly<Record<LocaleId, string>> = {
  en: "What changes",
  ja: "何が変わるか",
  "zh-CN": "有哪些变化",
};

export function categoryLabel(locale: LocaleId, category: Category): string {
  return CATEGORY_LABELS[locale][category];
}

export const RELEASE_REASONS = ["release.fresh", "release.undated", "release.stale"] as const;
export type ReleaseReason = (typeof RELEASE_REASONS)[number];

export interface ExplainLabels {
  readonly reason: string;
  readonly reasons: Readonly<Record<ReleaseReason, string>>;
  readonly impact: string;
  // `{impact}` is the release's impact, from 0 to 3.
  readonly impactValue: string;
}

// The rows under "why this was selected" on an entry page.
export const EXPLAIN_LABELS: Readonly<Record<LocaleId, ExplainLabels>> = {
  en: {
    reason: "Reason",
    reasons: {
      "release.fresh": "A new version of a watched tool",
      "release.undated": "A new version of a watched tool; the page gives no date",
      "release.stale": "Found only after its freshness window had passed",
    },
    impact: "Impact",
    impactValue: "{impact} / 3",
  },
  ja: {
    reason: "理由",
    reasons: {
      "release.fresh": "ウォッチ中ツールの新バージョン",
      "release.undated": "ウォッチ中ツールの新バージョン（ページに日付の記載なし）",
      "release.stale": "公開からしばらく経って見つかったリリース",
    },
    impact: "影響の大きさ",
    impactValue: "{impact} / 3",
  },
  "zh-CN": {
    reason: "原因",
    reasons: {
      "release.fresh": "关注的工具发布了新版本",
      "release.undated": "关注的工具发布了新版本（页面未注明日期）",
      "release.stale": "发布已久，过了时效期才发现",
    },
    impact: "影响程度",
    impactValue: "{impact} / 3",
  },
};

// The timeline panel that lists the watched tools' latest versions.
export const PANEL_TITLES: Readonly<Record<LocaleId, string>> = {
  en: "Watched tools",
  ja: "ウォッチ中のツール",
  "zh-CN": "关注的工具",
};

// How many tools the panel shows: `{count}` is the number.
export const PANEL_COUNTS: Readonly<Record<LocaleId, string>> = {
  en: "{count} tracked",
  ja: "{count} 件",
  "zh-CN": "{count} 个",
};

// The filter label for this source's entries.
export const SOURCE_TITLES: Readonly<Record<LocaleId, string>> = {
  en: "Releases",
  ja: "リリース",
  "zh-CN": "发布",
};

// Under a panel row whose latest version has no document yet or found nothing to report, when the
// row opens the newest earlier version that has one: `{figure}` is that version.
export const PANEL_FALLBACK_NOTES: Readonly<Record<LocaleId, string>> = {
  en: "No summary · opens {figure}",
  ja: "要点なし · {figure} を表示",
  "zh-CN": "暂无要点 · 查看 {figure}",
};
