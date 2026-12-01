import type { LocaleId } from "@tracker/engine";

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
