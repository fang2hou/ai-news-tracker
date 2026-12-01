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
