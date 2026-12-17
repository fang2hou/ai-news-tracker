import { AppError } from "@tracker/kernel";

import type { DigestPeriod, DigestSchedule } from "./digest.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const formats = new Map<string, Intl.DateTimeFormat>();

function wallClock(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formats.set(timeZone, format);
  }
  return format;
}

interface Wall {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function wallOf(at: number, timeZone: string): Wall {
  const parts = Object.fromEntries(
    wallClock(timeZone)
      .formatToParts(at)
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: parts["year"] ?? 0,
    month: parts["month"] ?? 0,
    day: parts["day"] ?? 0,
    hour: parts["hour"] ?? 0,
    minute: parts["minute"] ?? 0,
    second: parts["second"] ?? 0,
  };
}

// How far the zone's wall clock is ahead of UTC at `at`, in ms.
function offsetAt(at: number, timeZone: string): number {
  const wall = wallOf(at, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(at / 1000) * 1000;
}

function dateParts(date: string): readonly [number, number, number] {
  const [year, month, day] = date.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    throw new AppError("invalid_data", `"${date}" is not a date`);
  }
  return [year, month, day];
}

/** The calendar date `at` falls on in `timeZone`, as YYYY-MM-DD. */
export function localDate(at: number, timeZone: string): string {
  const wall = wallOf(at, timeZone);
  return isoDate(Date.UTC(wall.year, wall.month - 1, wall.day));
}

function isoDate(utcMidnight: number): string {
  return new Date(utcMidnight).toISOString().slice(0, 10);
}

/** `date` moved by `days` calendar days. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = dateParts(date);
  return isoDate(Date.UTC(year, month - 1, day + days));
}

/** The ISO weekday of a calendar date: 1 is Monday, 7 is Sunday. */
export function isoWeekday(date: string): number {
  const [year, month, day] = dateParts(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/**
 * The instant the wall clock in `timeZone` reads `time` (HH:MM) on `date`. A time a daylight
 * saving change repeats is its first instant. A time the change skips is read on the clock from
 * before the change, so it lands as far past the change as it was past the skipped hour's start:
 * 02:30 on a day the clock jumps from 02:00 to 03:00 is 03:30.
 */
export function zonedInstant(date: string, time: string, timeZone: string): number {
  const [year, month, day] = dateParts(date);
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The zone's offsets a day either side: a change near this date lies between them.
  const before = offsetAt(wall - DAY, timeZone);
  const after = offsetAt(wall + DAY, timeZone);
  const readsWall = (offset: number) => offsetAt(wall - offset, timeZone) === offset;
  const instants = [before, after].filter(readsWall).map((offset) => wall - offset);
  return instants.length === 0 ? wall - before : Math.min(...instants);
}

function stepDays(schedule: DigestSchedule): number {
  return schedule.every === "day" ? 1 : 7;
}

/**
 * The period of a digest whose window closes on the local date `key`. A weekly digest's key must
 * fall on its weekday; anything else is `invalid_data`.
 */
export function digestPeriod(
  schedule: DigestSchedule,
  timeZone: string,
  key: string,
): DigestPeriod {
  if (schedule.every === "week" && isoWeekday(key) !== schedule.weekday) {
    throw new AppError("invalid_data", `${key} is not the day this weekly digest closes on`);
  }
  const windowEnd = zonedInstant(key, schedule.closesAt, timeZone);
  const windowStart = zonedInstant(addDays(key, -stepDays(schedule)), schedule.closesAt, timeZone);
  return {
    key,
    windowStart,
    windowEnd,
    writeAt: windowEnd + schedule.writeAfterMinutes * MINUTE,
    publishAt: windowEnd + schedule.publishAfterMinutes * MINUTE,
    staleAt: windowEnd + schedule.staleAfterHours * HOUR,
  };
}

/** The latest period of a digest whose writing has begun by `at`. */
export function currentPeriod(
  schedule: DigestSchedule,
  timeZone: string,
  at: number,
): DigestPeriod {
  const today = localDate(at, timeZone);
  let key =
    schedule.every === "day"
      ? today
      : addDays(today, -((isoWeekday(today) - (schedule.weekday ?? 1) + 7) % 7));
  // A period's writing may begin days after its window closes, so step back until it has.
  for (let step = 0; step < 60; step += 1) {
    const period = digestPeriod(schedule, timeZone, key);
    if (period.writeAt <= at) return period;
    key = addDays(key, -stepDays(schedule));
  }
  throw new AppError("internal", "No period of the digest has begun");
}
