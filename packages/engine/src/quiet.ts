import type { QuietHours } from "./output.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const formats = new Map<string, Intl.DateTimeFormat>();

// The wall clock of `epoch` in `timeZone`, as the epoch it would be if that wall clock were UTC.
function wallClock(epoch: number, timeZone: string): number {
  let format = formats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formats.set(timeZone, format);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(epoch)) part[type] = Number(value);
  return Date.UTC(
    part["year"] ?? 0,
    (part["month"] ?? 1) - 1,
    part["day"],
    part["hour"],
    part["minute"],
    part["second"],
  );
}

function offsetAt(epoch: number, timeZone: string): number {
  return wallClock(epoch, timeZone) - Math.floor(epoch / 1000) * 1000;
}

// The first instant after `after` whose wall clock in `timeZone` reads `wall` or later. A wall
// time repeated by a clock change has two instants; one skipped by a clock change has none, and
// the clock change itself is then the answer.
function instantOf(wall: number, timeZone: string, after: number): number {
  const offsets = [offsetAt(wall - DAY, timeZone), offsetAt(wall + DAY, timeZone)];
  const exact = offsets
    .map((offset) => wall - offset)
    .filter((instant) => instant > after && wallClock(instant, timeZone) === wall);
  if (exact.length > 0) return Math.min(...exact);

  let low = wall - Math.max(...offsets);
  let high = wall - Math.min(...offsets);
  while (high - low > MINUTE) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (wallClock(middle, timeZone) < wall) low = middle;
    else high = middle;
  }
  return high;
}

function minutes(wallTime: string): number {
  const [hour, minute] = wallTime.split(":").map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

/**
 * When a notification held at `now` may go out: `now` itself outside the quiet window,
 * otherwise the instant the window ends. The window is wall-clock time in its own time zone,
 * so it follows daylight-saving changes: it ends when the local clock reads `end`, or at the
 * clock change that skips over `end`.
 */
export function releaseAt(now: number, quiet: QuietHours | undefined): number {
  if (quiet === undefined) return now;
  const start = minutes(quiet.start);
  const end = minutes(quiet.end);
  const wall = wallClock(now, quiet.timeZone);
  const midnight = Math.floor(wall / DAY) * DAY;
  const minuteOfDay = Math.floor((wall - midnight) / MINUTE);

  const crossesMidnight = start > end;
  const inWindow = crossesMidnight
    ? minuteOfDay >= start || minuteOfDay < end
    : minuteOfDay >= start && minuteOfDay < end;
  if (!inWindow) return now;

  const endsTomorrow = crossesMidnight && minuteOfDay >= start;
  const endWall = midnight + (endsTomorrow ? DAY : 0) + end * MINUTE;
  return instantOf(endWall, quiet.timeZone, now);
}

// No zone changes its offset twice within this, so a probe this far apart sees every change.
const PROBE = 12 * 60 * MINUTE;

// The first instant after `low` whose offset differs from the one at `low`; `high` has another.
function offsetChange(low: number, high: number, timeZone: string): number {
  const offset = offsetAt(low, timeZone);
  let before = low;
  let after = high;
  while (after - before > 1) {
    const middle = before + Math.floor((after - before) / 2);
    if (offsetAt(middle, timeZone) === offset) before = middle;
    else after = middle;
  }
  return after;
}

// How much of the wall-clock span [from, to) the window covers, on every day it touches.
function wallOverlap(from: number, to: number, quiet: QuietHours): number {
  const start = minutes(quiet.start) * MINUTE;
  const end = minutes(quiet.end) * MINUTE;
  const length = end > start ? end - start : DAY - start + end;
  let total = 0;
  for (let day = Math.floor(from / DAY) * DAY - DAY; day < to; day += DAY) {
    const open = day + start;
    total += Math.max(0, Math.min(open + length, to) - Math.max(open, from));
  }
  return total;
}

/**
 * How much of [from, to) falls inside the quiet window, by the same wall clock as `releaseAt`.
 * Between two clock changes an instant's wall clock is the instant plus a fixed offset, so the
 * span is cut at every change and each piece is measured on the wall clock.
 */
export function quietOverlap(from: number, to: number, quiet: QuietHours | undefined): number {
  if (quiet === undefined || to <= from) return 0;
  let total = 0;
  let pieceStart = from;
  let offset = offsetAt(from, quiet.timeZone);
  let probe = from;
  while (probe < to) {
    const next = Math.min(probe + PROBE, to);
    if (offsetAt(next, quiet.timeZone) === offset) {
      probe = next;
      continue;
    }
    const change = offsetChange(probe, next, quiet.timeZone);
    total += wallOverlap(pieceStart + offset, change + offset, quiet);
    pieceStart = change;
    offset = offsetAt(change, quiet.timeZone);
    probe = change;
  }
  return total + wallOverlap(pieceStart + offset, to + offset, quiet);
}
