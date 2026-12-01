import type { LocaleId } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

export type Instant = number | Date;

const INTL_LOCALES: Readonly<Record<LocaleId, string>> = {
  "zh-CN": "zh-CN",
  ja: "ja-JP",
  en: "en-US",
};

const toMillis = (value: Instant): number => (value instanceof Date ? value.getTime() : value);

function invalid(what: string, cause: unknown): AppError {
  return new AppError("invalid_data", `Cannot format ${what}.`, { cause });
}

const RELATIVE_UNITS = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
] as const;

const JA_DIGIT_SPACE = /(?<=\d)\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu;

/** Elapsed time from `time` to `now`, rounded toward zero: "3 hours ago", or "now" under a minute. */
export function formatRelativeTime(id: LocaleId, time: Instant, now: Instant): string {
  const seconds = Math.trunc((toMillis(time) - toMillis(now)) / 1_000);
  if (!Number.isFinite(seconds)) throw invalid("a relative time", seconds);
  const intl = INTL_LOCALES[id];
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= size) {
      const text = new Intl.RelativeTimeFormat(intl, { numeric: "always" }).format(
        Math.trunc(seconds / size),
        unit,
      );
      // ICU spaces a digit from the unit in Japanese ("3 時間前"); Japanese is set without it.
      return id === "ja" ? text.replace(JA_DIGIT_SPACE, "") : text;
    }
  }
  return new Intl.RelativeTimeFormat(intl, { numeric: "auto" }).format(0, "second");
}

/** An absolute date and time in the named IANA time zone, which every caller must choose. */
export function formatDateTime(id: LocaleId, time: Instant, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(INTL_LOCALES[id], {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(time);
  } catch (error) {
    throw invalid("a date and time", error);
  }
}

/** A count in full with grouping below 10,000 and compact (1.2万, 12K) from there. */
export function formatCount(id: LocaleId, value: number): string {
  const intl = INTL_LOCALES[id];
  if (Math.abs(value) < 10_000) return new Intl.NumberFormat(intl).format(value);
  return new Intl.NumberFormat(intl, { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}
