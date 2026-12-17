import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { digestScheduleSchema } from "./digest.ts";
import type { DigestSchedule } from "./digest.ts";
import {
  currentPeriod,
  digestPeriod,
  isoWeekday,
  localDate,
  zonedInstant,
} from "./digest-period.ts";

const TOKYO = "Asia/Tokyo";
const DAILY: DigestSchedule = {
  every: "day",
  closesAt: "07:30",
  writeAfterMinutes: 0,
  publishAfterMinutes: 30,
  staleAfterHours: 4,
};
const WEEKLY: DigestSchedule = {
  every: "week",
  weekday: 1,
  closesAt: "00:00",
  writeAfterMinutes: 300,
  publishAfterMinutes: 300,
  staleAfterHours: 24,
};
const at = (iso: string): number => Date.parse(iso);

function hours(zone: string, key: string): number {
  const period = digestPeriod(DAILY, zone, key);
  return (period.windowEnd - period.windowStart) / 3_600_000;
}

describe("digest periods", () => {
  test("a daily window is the 24 hours before 07:30 in Tokyo, which is 22:30 UTC", () => {
    assert.deepStrictEqual(digestPeriod(DAILY, TOKYO, "2026-12-17"), {
      key: "2026-12-17",
      windowStart: at("2026-12-15T22:30:00Z"),
      windowEnd: at("2026-12-16T22:30:00Z"),
      writeAt: at("2026-12-16T22:30:00Z"),
      publishAt: at("2026-12-16T23:00:00Z"),
      staleAt: at("2026-12-17T02:30:00Z"),
    });
  });

  test("the current daily period turns over at the instant its window closes", () => {
    assert.equal(currentPeriod(DAILY, TOKYO, at("2026-12-16T22:29:59.999Z")).key, "2026-12-16");
    assert.equal(currentPeriod(DAILY, TOKYO, at("2026-12-16T22:30:00Z")).key, "2026-12-17");
    // Late in the Tokyo day, still the period that closed that morning.
    assert.equal(currentPeriod(DAILY, TOKYO, at("2026-12-17T14:59:00Z")).key, "2026-12-17");
    // Just after midnight in Tokyo, the new calendar day has no closed window yet.
    assert.equal(currentPeriod(DAILY, TOKYO, at("2026-12-17T15:01:00Z")).key, "2026-12-17");
  });

  test("consecutive daily windows tile with no gap and no overlap", () => {
    const first = digestPeriod(DAILY, TOKYO, "2026-12-16");
    const second = digestPeriod(DAILY, TOKYO, "2026-12-17");
    assert.equal(first.windowEnd, second.windowStart);
  });

  test("a weekly window runs from Monday 00:00 to Monday 00:00 in Tokyo", () => {
    assert.deepStrictEqual(digestPeriod(WEEKLY, TOKYO, "2026-12-14"), {
      key: "2026-12-14",
      windowStart: at("2026-12-06T15:00:00Z"),
      windowEnd: at("2026-12-13T15:00:00Z"),
      writeAt: at("2026-12-13T20:00:00Z"),
      publishAt: at("2026-12-13T20:00:00Z"),
      staleAt: at("2026-12-14T15:00:00Z"),
    });
  });

  test("the current weekly period rolls over on Monday at 05:00 in Tokyo", () => {
    // Sunday 23:00 and Monday 04:59 in Tokyo: still the week that closed the Monday before.
    assert.equal(currentPeriod(WEEKLY, TOKYO, at("2026-12-13T14:00:00Z")).key, "2026-12-07");
    assert.equal(currentPeriod(WEEKLY, TOKYO, at("2026-12-13T19:59:00Z")).key, "2026-12-07");
    assert.equal(currentPeriod(WEEKLY, TOKYO, at("2026-12-13T20:00:00Z")).key, "2026-12-14");
    // Thursday of the same week.
    assert.equal(currentPeriod(WEEKLY, TOKYO, at("2026-12-17T03:00:00Z")).key, "2026-12-14");
  });

  test("the weekly write and the Monday daily never start at the same time", () => {
    const monday = "2026-12-14";
    const weekly = digestPeriod(WEEKLY, TOKYO, monday);
    const daily = digestPeriod(DAILY, TOKYO, monday);
    assert.ok(daily.writeAt - weekly.writeAt >= 2 * 3_600_000);
  });

  test("a weekly key that is not the closing weekday is refused", () => {
    assert.equal(isoWeekday("2026-12-14"), 1);
    assert.equal(isoWeekday("2026-12-20"), 7);
    assert.throws(() => digestPeriod(WEEKLY, TOKYO, "2026-12-15"), { code: "invalid_data" });
  });

  test("local dates and instants follow the zone, across a daylight saving change too", () => {
    assert.equal(localDate(at("2026-12-16T15:00:00Z"), TOKYO), "2026-12-17");
    assert.equal(localDate(at("2026-12-16T14:59:59Z"), TOKYO), "2026-12-16");
    const york = "America/New_York";
    assert.equal(zonedInstant("2026-03-07", "07:30", york), at("2026-03-07T12:30:00Z"));
    assert.equal(zonedInstant("2026-03-09", "07:30", york), at("2026-03-09T11:30:00Z"));
    const spring = digestPeriod(DAILY, york, "2026-03-08");
    assert.equal(spring.windowEnd - spring.windowStart, 23 * 3_600_000);
  });

  test("a repeated time is its first instant and a skipped one is read on the earlier clock", () => {
    const york = "America/New_York";
    const angeles = "America/Los_Angeles";
    const berlin = "Europe/Berlin";
    const sydney = "Australia/Sydney";
    const cases: readonly (readonly [string, string, string, string])[] = [
      // Falling back, behind UTC: after the change, and in the repeated hour.
      ["2026-11-01", "07:30", angeles, "2026-11-01T15:30:00Z"],
      ["2026-11-01", "02:30", york, "2026-11-01T07:30:00Z"],
      ["2026-11-01", "01:30", york, "2026-11-01T05:30:00Z"],
      ["2026-11-01", "00:30", york, "2026-11-01T04:30:00Z"],
      // Falling back, ahead of UTC.
      ["2026-10-25", "02:30", berlin, "2026-10-25T00:30:00Z"],
      ["2026-10-25", "07:30", berlin, "2026-10-25T06:30:00Z"],
      ["2026-04-05", "02:30", sydney, "2026-04-04T15:30:00Z"],
      // Springing forward: the skipped 02:30 is 03:30 on the new clock.
      ["2026-03-08", "02:30", york, "2026-03-08T07:30:00Z"],
      ["2026-03-08", "07:30", angeles, "2026-03-08T14:30:00Z"],
      ["2026-03-29", "02:30", berlin, "2026-03-29T01:30:00Z"],
      ["2026-10-04", "02:30", sydney, "2026-10-03T16:30:00Z"],
    ];
    for (const [date, time, zone, expected] of cases) {
      assert.equal(
        new Date(zonedInstant(date, time, zone)).toISOString(),
        new Date(expected).toISOString(),
        `${date} ${time} ${zone}`,
      );
    }
  });

  test("a window closes at the same local time every day, so it spans 23 or 25 hours across a change", () => {
    assert.equal(hours("America/Los_Angeles", "2026-03-08"), 23);
    assert.equal(hours("America/Los_Angeles", "2026-11-01"), 25);
    assert.equal(hours("America/Los_Angeles", "2026-11-02"), 24);
    assert.equal(hours("Europe/Berlin", "2026-03-29"), 23);
    assert.equal(hours("Europe/Berlin", "2026-10-25"), 25);
    assert.equal(hours("Australia/Sydney", "2026-04-05"), 25);
    assert.equal(hours("Australia/Sydney", "2026-10-04"), 23);
    assert.equal(hours(TOKYO, "2026-11-01"), 24);
    const week = digestPeriod(WEEKLY, "Europe/Berlin", "2026-10-26");
    assert.equal((week.windowEnd - week.windowStart) / 3_600_000, 7 * 24 + 1);
  });

  test("the schedule schema holds the fields to one another", () => {
    assert.equal(digestScheduleSchema.safeParse(DAILY).success, true);
    assert.equal(digestScheduleSchema.safeParse(WEEKLY).success, true);
    assert.equal(digestScheduleSchema.safeParse({ ...DAILY, weekday: 1 }).success, false);
    assert.equal(digestScheduleSchema.safeParse({ ...DAILY, every: "week" }).success, false);
    assert.equal(digestScheduleSchema.safeParse({ ...DAILY, closesAt: "24:00" }).success, false);
    assert.equal(
      digestScheduleSchema.safeParse({ ...DAILY, writeAfterMinutes: 40 }).success,
      false,
    );
    assert.equal(digestScheduleSchema.safeParse({ ...DAILY, staleAfterHours: 0 }).success, false);
  });
});
