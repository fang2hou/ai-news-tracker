import assert from "node:assert/strict";
import { test } from "node:test";

import { releaseAt } from "./quiet.ts";

const at = (iso: string): number => Date.parse(iso);
const iso = (epoch: number): string => new Date(epoch).toISOString();

const tokyoNight = { start: "23:00", end: "07:00", timeZone: "Asia/Tokyo" };

test("no quiet hours never hold", () => {
  assert.equal(releaseAt(1_000, undefined), 1_000);
});

test("outside the window the release is now", () => {
  for (const now of [
    "2026-12-01T07:00:00+09:00",
    "2026-12-01T12:00:00+09:00",
    "2026-12-01T22:59:59+09:00",
  ]) {
    assert.equal(releaseAt(at(now), tokyoNight), at(now));
  }
});

test("a window across midnight releases at its end, before and after midnight", () => {
  const release = "2026-12-02T07:00:00+09:00";
  assert.equal(iso(releaseAt(at("2026-12-01T23:00:00+09:00"), tokyoNight)), iso(at(release)));
  assert.equal(iso(releaseAt(at("2026-12-01T23:30:15.250+09:00"), tokyoNight)), iso(at(release)));
  assert.equal(iso(releaseAt(at("2026-12-02T00:00:00+09:00"), tokyoNight)), iso(at(release)));
  assert.equal(iso(releaseAt(at("2026-12-02T06:59:59.999+09:00"), tokyoNight)), iso(at(release)));
});

test("a window within one day", () => {
  const lunch = { start: "12:00", end: "13:30", timeZone: "Europe/Berlin" };
  assert.equal(
    iso(releaseAt(at("2026-07-01T12:10:00+02:00"), lunch)),
    iso(at("2026-07-01T13:30:00+02:00")),
  );
  assert.equal(releaseAt(at("2026-07-01T13:30:00+02:00"), lunch), at("2026-07-01T13:30:00+02:00"));
  assert.equal(releaseAt(at("2026-07-01T11:59:00+02:00"), lunch), at("2026-07-01T11:59:00+02:00"));
});

test("a window is wall-clock time, not the runtime's time zone", () => {
  const kolkata = { start: "22:00", end: "06:30", timeZone: "Asia/Kolkata" };
  assert.equal(iso(releaseAt(at("2026-05-05T18:00:00Z"), kolkata)), "2026-05-06T01:00:00.000Z");
});

test("spring forward: the night is an hour shorter", () => {
  const night = { start: "23:00", end: "07:00", timeZone: "America/New_York" };
  assert.equal(iso(releaseAt(at("2026-03-07T23:30:00-05:00"), night)), "2026-03-08T11:00:00.000Z");
  assert.equal(iso(releaseAt(at("2026-03-06T23:30:00-05:00"), night)), "2026-03-07T12:00:00.000Z");
});

test("spring forward: an end the clock skips releases at the clock change", () => {
  const night = { start: "23:00", end: "02:30", timeZone: "America/New_York" };
  assert.equal(iso(releaseAt(at("2026-03-07T23:30:00-05:00"), night)), "2026-03-08T07:00:00.000Z");
  assert.equal(iso(releaseAt(at("2026-03-08T01:59:00-05:00"), night)), "2026-03-08T07:00:00.000Z");
  assert.equal(releaseAt(at("2026-03-08T03:00:00-04:00"), night), at("2026-03-08T03:00:00-04:00"));
});

test("fall back: the night is an hour longer", () => {
  const night = { start: "23:00", end: "07:00", timeZone: "America/New_York" };
  assert.equal(iso(releaseAt(at("2026-10-31T23:30:00-04:00"), night)), "2026-11-01T12:00:00.000Z");
});

test("fall back: an end the clock repeats holds again on the second pass", () => {
  const night = { start: "23:00", end: "01:30", timeZone: "America/New_York" };
  assert.equal(iso(releaseAt(at("2026-11-01T00:30:00-04:00"), night)), "2026-11-01T05:30:00.000Z");
  assert.equal(releaseAt(at("2026-11-01T01:45:00-04:00"), night), at("2026-11-01T01:45:00-04:00"));
  assert.equal(iso(releaseAt(at("2026-11-01T01:10:00-05:00"), night)), "2026-11-01T06:30:00.000Z");
});

test("a start the clock skips: the window opens at the clock change", () => {
  const early = { start: "02:30", end: "05:00", timeZone: "America/New_York" };
  assert.equal(releaseAt(at("2026-03-08T01:59:00-05:00"), early), at("2026-03-08T01:59:00-05:00"));
  assert.equal(iso(releaseAt(at("2026-03-08T03:00:00-04:00"), early)), "2026-03-08T09:00:00.000Z");
});

test("half-hour clock changes", () => {
  const night = { start: "22:00", end: "06:00", timeZone: "Australia/Lord_Howe" };
  assert.equal(iso(releaseAt(at("2026-04-04T12:00:00Z"), night)), "2026-04-04T19:30:00.000Z");
  assert.equal(iso(releaseAt(at("2026-10-03T12:00:00Z"), night)), "2026-10-03T19:00:00.000Z");
});

test("around every clock change the release is in the future and outside the window", () => {
  const windows = [
    { start: "23:00", end: "02:30", timeZone: "America/New_York" },
    { start: "01:15", end: "01:45", timeZone: "America/New_York" },
    { start: "22:00", end: "06:00", timeZone: "Australia/Lord_Howe" },
    { start: "02:00", end: "03:00", timeZone: "Europe/Berlin" },
  ];
  const changes = [
    "2026-03-08",
    "2026-11-01",
    "2026-04-05",
    "2026-10-04",
    "2026-03-29",
    "2026-10-25",
  ];
  for (const quiet of windows) {
    for (const day of changes) {
      const from = at(`${day}T00:00:00Z`) - 36 * 3_600_000;
      for (let now = from; now < from + 72 * 3_600_000; now += 7 * 60_000) {
        const release = releaseAt(now, quiet);
        assert.ok(release >= now, `released into the past from ${iso(now)}`);
        assert.ok(release - now <= 9 * 3_600_000, `held too long from ${iso(now)}`);
        assert.equal(
          releaseAt(release, quiet),
          release,
          `released into the window from ${iso(now)}`,
        );
      }
    }
  }
});
