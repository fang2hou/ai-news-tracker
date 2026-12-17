import assert from "node:assert/strict";
import { test } from "node:test";

import type { LocaleId } from "@tracker/engine";
import { AppError } from "@tracker/kernel";

import {
  formatClock,
  formatCount,
  formatDateTime,
  formatDay,
  formatMonthDay,
  formatMoment,
  formatRelativeTime,
  formatWeekday,
} from "./format.ts";

const now = Date.UTC(2026, 2, 5, 6, 4, 0);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number): number => now - ms;

const relative: readonly (readonly [string, number, Record<LocaleId, string>])[] = [
  ["under a minute", ago(20 * SECOND), { "zh-CN": "现在", ja: "今", en: "now" }],
  ["minutes", ago(5 * MINUTE), { "zh-CN": "5分钟前", ja: "5分前", en: "5 minutes ago" }],
  [
    "rounds down",
    ago(3 * HOUR + 59 * MINUTE),
    { "zh-CN": "3小时前", ja: "3時間前", en: "3 hours ago" },
  ],
  ["one hour", ago(HOUR), { "zh-CN": "1小时前", ja: "1時間前", en: "1 hour ago" }],
  ["days", ago(2 * DAY), { "zh-CN": "2天前", ja: "2日前", en: "2 days ago" }],
  ["months", ago(65 * DAY), { "zh-CN": "2个月前", ja: "2か月前", en: "2 months ago" }],
  ["years", ago(800 * DAY), { "zh-CN": "2年前", ja: "2年前", en: "2 years ago" }],
  [
    "the future",
    now + 2 * HOUR + 5 * SECOND,
    { "zh-CN": "2小时后", ja: "2時間後", en: "in 2 hours" },
  ],
];

for (const [name, time, expected] of relative) {
  test(`relative time: ${name}`, () => {
    for (const id of ["zh-CN", "ja", "en"] as const) {
      assert.equal(formatRelativeTime(id, time, now), expected[id], id);
    }
  });
}

test("Japanese relative time has no space between the number and the unit", () => {
  const units: readonly (readonly [number, string, string])[] = [
    [5 * MINUTE, "5分前", "5分後"],
    [3 * HOUR, "3時間前", "3時間後"],
    [2 * DAY, "2日前", "2日後"],
    [65 * DAY, "2か月前", "2か月後"],
    [800 * DAY, "2年前", "2年後"],
  ];
  for (const [span, past, future] of units) {
    assert.equal(formatRelativeTime("ja", ago(span), now), past);
    assert.equal(formatRelativeTime("ja", now + span, now), future);
  }
});

test("zh-CN and en keep the spacing Intl produces", () => {
  assert.equal(formatRelativeTime("zh-CN", now + 2 * DAY, now), "2天后");
  assert.equal(formatRelativeTime("en", now + 2 * DAY, now), "in 2 days");
});

test("relative time accepts a Date and rejects an invalid one", () => {
  assert.equal(formatRelativeTime("en", new Date(ago(3 * HOUR)), new Date(now)), "3 hours ago");
  assert.throws(() => formatRelativeTime("en", Number.NaN, now), AppError);
});

const plain = (text: string): string => text.replaceAll("\u202f", " ");

test("date and time follow the locale and the explicit time zone", () => {
  assert.equal(formatDateTime("zh-CN", now, "Asia/Tokyo"), "2026年3月5日 15:04");
  assert.equal(formatDateTime("ja", now, "Asia/Tokyo"), "2026/03/05 15:04");
  assert.equal(plain(formatDateTime("en", now, "Asia/Tokyo")), "Mar 5, 2026, 3:04 PM");
  assert.equal(plain(formatDateTime("en", now, "America/Los_Angeles")), "Mar 4, 2026, 10:04 PM");
  assert.equal(formatDateTime("zh-CN", new Date(now), "UTC"), "2026年3月5日 06:04");
});

test("an unknown time zone or an invalid date throws an AppError", () => {
  assert.throws(() => formatDateTime("en", now, "Not/AZone"), AppError);
  assert.throws(() => formatDateTime("en", Number.NaN, "UTC"), AppError);
});

test("counts are written in full below 10,000 and compact from there", () => {
  const counts: readonly (readonly [number, Record<LocaleId, string>])[] = [
    [0, { "zh-CN": "0", ja: "0", en: "0" }],
    [1234, { "zh-CN": "1,234", ja: "1,234", en: "1,234" }],
    [9999, { "zh-CN": "9,999", ja: "9,999", en: "9,999" }],
    [12_345, { "zh-CN": "1.2万", ja: "1.2万", en: "12.3K" }],
    [100_000, { "zh-CN": "10万", ja: "10万", en: "100K" }],
    [2_500_000, { "zh-CN": "250万", ja: "250万", en: "2.5M" }],
  ];
  for (const [value, expected] of counts) {
    for (const id of ["zh-CN", "ja", "en"] as const) {
      assert.equal(formatCount(id, value), expected[id], `${id} ${value}`);
    }
  }
});

test("a day reads in each locale's own form, in the named time zone", () => {
  // 00:15 on December 1 in Tokyo is still November 30 in UTC.
  const at = Date.UTC(2026, 10, 30, 15, 15);
  assert.equal(formatDay("ja", at, "Asia/Tokyo"), "12月1日（火）");
  assert.equal(formatDay("zh-CN", at, "Asia/Tokyo"), "12月1日 周二");
  assert.equal(formatDay("en", at, "Asia/Tokyo"), "Tue, Dec 1");
  assert.equal(formatDay("en", at, "UTC"), "Mon, Nov 30");
  assert.equal(formatMonthDay("ja", at, "Asia/Tokyo"), "12月1日");
  assert.equal(formatMonthDay("zh-CN", at, "Asia/Tokyo"), "12月1日");
  assert.equal(formatMonthDay("en", at, "Asia/Tokyo"), "Dec 1");
  assert.equal(formatMonthDay("en", at, "UTC"), "Nov 30");
  assert.equal(formatClock("ja", at, "Asia/Tokyo"), "00:15");
  assert.equal(formatClock("en", Date.UTC(2026, 0, 1, 13, 5), "UTC"), "13:05");
  assert.throws(() => formatDay("en", at, "Not/AZone"), { code: "invalid_data" });
});

test("a moment reads as the date and time, with the year only when it is not this year's", () => {
  const at = Date.UTC(2026, 11, 1, 1, 42);
  assert.equal(formatMoment("ja", at, "Asia/Tokyo", at), "12月1日 10:42");
  assert.equal(formatMoment("zh-CN", at, "Asia/Tokyo", at), "12月1日 10:42");
  assert.equal(formatMoment("en", at, "Asia/Tokyo", at), "Dec 1, 10:42");
  const later = Date.UTC(2027, 1, 1);
  assert.equal(formatMoment("ja", at, "Asia/Tokyo", later), "2026年12月1日 10:42");
  assert.equal(formatMoment("en", at, "Asia/Tokyo", later), "Dec 1, 2026, 10:42");
});

test("a weekday is named in the form each locale writes it", () => {
  assert.deepEqual(
    [1, 7].map((day) => formatWeekday("zh-CN", day)),
    ["周一", "周日"],
  );
  assert.deepEqual(
    [1, 7].map((day) => formatWeekday("ja", day)),
    ["月曜日", "日曜日"],
  );
  assert.deepEqual(
    [1, 7].map((day) => formatWeekday("en", day)),
    ["Monday", "Sunday"],
  );
});

test("a weekday outside 1 to 7, or not a whole number, throws an AppError", () => {
  for (const weekday of [0, 8, 1.5, Number.NaN]) {
    assert.throws(() => formatWeekday("en", weekday), AppError);
  }
});
