import assert from "node:assert/strict";
import { test } from "node:test";

import { quietOverlap, releaseAt } from "./quiet.ts";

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

const HOUR = 3_600_000;
const MINUTE = 60_000;

test("no quiet hours or an empty span overlap nothing", () => {
  assert.equal(quietOverlap(0, 10 * HOUR, undefined), 0);
  const from = at("2026-12-01T23:30:00+09:00");
  assert.equal(quietOverlap(from, from, tokyoNight), 0);
  assert.equal(quietOverlap(from, from - 1, tokyoNight), 0);
});

test("a span outside the window overlaps nothing; a span inside it overlaps itself", () => {
  assert.equal(
    quietOverlap(at("2026-12-01T07:00:00+09:00"), at("2026-12-01T23:00:00+09:00"), tokyoNight),
    0,
  );
  const inside = [at("2026-12-01T23:10:00.250+09:00"), at("2026-12-02T06:59:59.999+09:00")];
  assert.equal(
    quietOverlap(inside[0] ?? 0, inside[1] ?? 0, tokyoNight),
    (inside[1] ?? 0) - (inside[0] ?? 0),
  );
});

test("partial overlaps at either end and whole nights in between", () => {
  const evening = at("2026-12-01T22:00:00+09:00");
  assert.equal(quietOverlap(evening, at("2026-12-02T01:00:00+09:00"), tokyoNight), 2 * HOUR);
  assert.equal(quietOverlap(evening, at("2026-12-02T09:00:00+09:00"), tokyoNight), 8 * HOUR);
  assert.equal(
    quietOverlap(at("2026-12-02T05:30:00+09:00"), at("2026-12-02T09:00:00+09:00"), tokyoNight),
    1.5 * HOUR,
  );
  assert.equal(quietOverlap(evening, evening + 3 * 24 * HOUR, tokyoNight), 3 * 8 * HOUR);
});

test("a window within one day overlaps once a day", () => {
  const lunch = { start: "12:00", end: "13:30", timeZone: "Europe/Berlin" };
  const from = at("2026-07-01T12:45:00+02:00");
  assert.equal(quietOverlap(from, from + 2 * 24 * HOUR, lunch), (45 + 90 + 45) * MINUTE);
  assert.equal(
    quietOverlap(at("2026-07-01T09:00:00+02:00"), at("2026-07-01T12:00:00+02:00"), lunch),
    0,
  );
});

test("a spring-forward night is an hour shorter and a fall-back night an hour longer", () => {
  const night = { start: "23:00", end: "07:00", timeZone: "America/New_York" };
  const day = 24 * HOUR;
  assert.equal(
    quietOverlap(at("2026-03-07T12:00:00-05:00"), at("2026-03-07T12:00:00-05:00") + day, night),
    7 * HOUR,
  );
  assert.equal(
    quietOverlap(at("2026-10-31T12:00:00-04:00"), at("2026-10-31T12:00:00-04:00") + day, night),
    9 * HOUR,
  );
});

test("a window the fall-back clock enters twice counts both passes", () => {
  const night = { start: "23:00", end: "01:30", timeZone: "America/New_York" };
  assert.equal(
    quietOverlap(at("2026-10-31T20:00:00-04:00"), at("2026-11-01T04:00:00-05:00"), night),
    3 * HOUR,
  );
});

// Inside, by releaseAt's own definition, for every minute of three days around each change.
function bruteForce(
  from: number,
  minutesLong: number,
  quiet: { start: string; end: string; timeZone: string },
): number[] {
  const prefix = [0];
  for (let minute = 0; minute < minutesLong; minute += 1) {
    const now = from + minute * MINUTE;
    prefix.push((prefix.at(-1) ?? 0) + (releaseAt(now, quiet) > now ? MINUTE : 0));
  }
  return prefix;
}

test("around clock changes the overlap agrees with releaseAt, minute by minute", () => {
  const cases = [
    [{ start: "23:00", end: "02:30", timeZone: "America/New_York" }, ["2026-03-08", "2026-11-01"]],
    [{ start: "01:15", end: "01:45", timeZone: "America/New_York" }, ["2026-03-08", "2026-11-01"]],
    [
      { start: "22:00", end: "06:00", timeZone: "Australia/Lord_Howe" },
      ["2026-04-05", "2026-10-04"],
    ],
    [{ start: "02:00", end: "03:00", timeZone: "Europe/Berlin" }, ["2026-03-29", "2026-10-25"]],
  ] as const;
  let seed = 7;
  const next = (bound: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % bound;
  };
  for (const [quiet, days] of cases) {
    for (const day of days) {
      const from = at(`${day}T00:00:00Z`) - 36 * HOUR;
      const span = 72 * 60;
      const prefix = bruteForce(from, span, quiet);
      for (let sample = 0; sample < 150; sample += 1) {
        const a = next(span);
        const b = a + next(span - a + 1);
        assert.equal(
          quietOverlap(from + a * MINUTE, from + b * MINUTE, quiet),
          (prefix[b] ?? 0) - (prefix[a] ?? 0),
          `${quiet.timeZone} ${quiet.start}-${quiet.end} from ${iso(from + a * MINUTE)} to ${iso(from + b * MINUTE)}`,
        );
      }
    }
  }
});
