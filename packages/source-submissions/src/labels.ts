import type { RubricDimension } from "@tracker/editorial";
import type { LocaleId } from "@tracker/engine";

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
