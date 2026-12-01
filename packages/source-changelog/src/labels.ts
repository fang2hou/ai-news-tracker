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

export function categoryLabel(locale: LocaleId, category: Category): string {
  return CATEGORY_LABELS[locale][category];
}
