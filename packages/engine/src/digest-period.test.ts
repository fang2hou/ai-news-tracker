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
