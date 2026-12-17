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

function parts(id: LocaleId, time: Instant, timeZone: string, options: Intl.DateTimeFormatOptions) {
  try {
    const found: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
    for (const part of new Intl.DateTimeFormat(INTL_LOCALES[id], {
      ...options,
      timeZone,
    }).formatToParts(time)) {
      found[part.type] = part.value;
    }
    return found;
  } catch (error) {
    throw invalid("a date", error);
  }
}

/**
 * A calendar day in the named time zone, with its weekday: 12月1日（火）, 12月1日 周二,
 * Tue, Dec 1. Japanese sets the weekday in full-width parentheses, which Intl does not.
 */
export function formatDay(id: LocaleId, time: Instant, timeZone: string): string {
  if (id === "en") {
    const { weekday, month, day } = parts(id, time, timeZone, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    return `${weekday ?? ""}, ${month ?? ""} ${day ?? ""}`;
  }
  const { weekday, month, day } = parts(id, time, timeZone, {
    weekday: "short",
    month: "numeric",
    day: "numeric",
  });
  return id === "ja"
    ? `${month ?? ""}月${day ?? ""}日（${weekday ?? ""}）`
    : `${month ?? ""}月${day ?? ""}日 ${weekday ?? ""}`;
}

/** A calendar day in the named time zone, without its weekday: 12月1日, Dec 1. */
export function formatMonthDay(id: LocaleId, time: Instant, timeZone: string): string {
  if (id === "en") {
    const { month, day } = parts(id, time, timeZone, { month: "short", day: "numeric" });
    return `${month ?? ""} ${day ?? ""}`;
  }
  const { month, day } = parts(id, time, timeZone, { month: "numeric", day: "numeric" });
  return `${month ?? ""}月${day ?? ""}日`;
}

/** The name of a weekday, 1 (Monday) to 7 (Sunday): 周一, 月曜日, Monday. */
export function formatWeekday(id: LocaleId, weekday: number): string {
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
    throw invalid("a weekday", weekday);
  }
  // 2024-01-01 was a Monday; the zone is fixed so the name never shifts with the host's.
  const time = Date.UTC(2024, 0, weekday);
  // Chinese writes the weekday as 周一, the form formatDay uses; the others read best in full.
  return new Intl.DateTimeFormat(INTL_LOCALES[id], {
    weekday: id === "zh-CN" ? "short" : "long",
    timeZone: "UTC",
  }).format(time);
}

/** The time of day on a 24-hour clock in the named time zone: 09:15. */
export function formatClock(id: LocaleId, time: Instant, timeZone: string): string {
  const { hour, minute } = parts(id, time, timeZone, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${hour ?? ""}:${minute ?? ""}`;
}

/**
 * A date and time without the weekday, in the named time zone: 12月1日 10:42, Dec 1, 10:42. The
 * year is added when it is not the year of `now` there.
 */
export function formatMoment(id: LocaleId, time: Instant, timeZone: string, now: Instant): string {
  const { year, month, day, hour, minute } = parts(id, time, timeZone, {
    year: "numeric",
    month: id === "en" ? "short" : "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const sameYear = parts(id, now, timeZone, { year: "numeric" }).year === year;
  const clock = `${hour ?? ""}:${minute ?? ""}`;
  if (id === "en") {
    return `${month ?? ""} ${day ?? ""}${sameYear ? "" : `, ${year ?? ""}`}, ${clock}`;
  }
  return `${sameYear ? "" : `${year ?? ""}年`}${month ?? ""}月${day ?? ""}日 ${clock}`;
}
