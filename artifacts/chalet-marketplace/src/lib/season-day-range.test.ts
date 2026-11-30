import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPACT_SEASON_DAYS, filterSeasonDays, seasonDays, seasonMonthLabel, selectSeasonRange, type SeasonRangeState } from "./season-day-range";
import { toggleSeasonDate } from "./season-selection";

const empty: SeasonRangeState = { dates: [], anchor: null, limitHit: false };
const bounds = { start: "2027-01-08", end: "2027-01-16", today: "2026-11-29" };

test("all nine days are retained across the Hijri month boundary", () => {
  const days = seasonDays(bounds.start, bounds.end);
  assert.equal(days.length, 9);
  assert.equal(days[0], bounds.start);
  assert.equal(days[8], bounds.end);
  assert.notEqual(seasonMonthLabel(days[0], "hijri"), seasonMonthLabel(days[1], "hijri"));
  assert.equal(seasonMonthLabel(days[1], "hijri"), seasonMonthLabel(days[8], "hijri"));
});

test("Gregorian month/year boundaries and leap days keep every date exactly once", () => {
  assert.deepEqual(seasonDays("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(seasonDays("2028-02-28", "2028-03-01"), ["2028-02-28", "2028-02-29", "2028-03-01"]);
  assert.deepEqual(seasonDays("2027-02-29", "2027-03-01"), []);
  assert.deepEqual(seasonDays("invalid", "2027-03-01"), []);
  assert.deepEqual(seasonDays("2027-03-02", "2027-03-01"), []);
});

test("two clicks select a contiguous range across Hijri months, forwards and backwards", () => {
  const first = selectSeasonRange(empty, bounds.start, bounds);
  assert.equal(first.anchor, bounds.start);
  const result = selectSeasonRange(first, "2027-01-10", bounds);
  assert.deepEqual(result, { dates: ["2027-01-08", "2027-01-09", "2027-01-10"], anchor: null, limitHit: false });
  const backwards = selectSeasonRange(selectSeasonRange(empty, "2027-01-10", bounds), bounds.start, bounds);
  assert.deepEqual(backwards, result);
});

test("Gregorian month crossing includes both endpoints", () => {
  const b = { start: "2026-12-30", end: "2027-01-03", today: "2026-11-29" };
  const result = selectSeasonRange(selectSeasonRange(empty, "2026-12-31", b), "2027-01-02", b);
  assert.deepEqual(result.dates, ["2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.equal(result.anchor, null);
});

test("clicking the anchor cancels; clicking after completion starts a new range", () => {
  const first = selectSeasonRange(empty, bounds.start, bounds);
  assert.deepEqual(selectSeasonRange(first, bounds.start, bounds), empty);
  const completed = selectSeasonRange(first, "2027-01-10", bounds);
  assert.deepEqual(selectSeasonRange(completed, "2027-01-12", bounds), {
    dates: ["2027-01-12"], anchor: "2027-01-12", limitHit: false,
  });
  // The clear action uses the same empty state: a subsequent click cannot reuse the old anchor.
  assert.deepEqual(selectSeasonRange(empty, "2027-01-14", bounds).dates, ["2027-01-14"]);
});

test("past dates, invalid dates and out-of-season clicks preserve the current range", () => {
  const b = { ...bounds, today: "2027-01-10" };
  const current = selectSeasonRange(empty, "2027-01-11", b);
  for (const date of ["2027-01-09", "2027-01-17", "2027-02-30", "garbage"]) {
    assert.equal(selectSeasonRange(current, date, b), current);
  }
});

test("limit rejection keeps the anchor so the guest can choose a closer end", () => {
  const b = { start: "2027-01-01", end: "2027-04-30", today: "2026-11-29" };
  const current = selectSeasonRange(empty, "2027-01-01", b);
  const rejected = selectSeasonRange(current, "2027-04-01", b);
  assert.equal(rejected.limitHit, true);
  assert.equal(rejected.anchor, "2027-01-01");
  assert.deepEqual(rejected.dates, ["2027-01-01"]);
  assert.equal(selectSeasonRange(rejected, "2027-01-03", b).dates.length, 3);
});

test("single day still replaces and toggles off across month boundaries", () => {
  const b = { min: bounds.start, max: bounds.end, today: bounds.today, selectionMode: "single" as const };
  assert.deepEqual(toggleSeasonDate(["2027-01-08"], "2027-01-10", b), ["2027-01-10"]);
  assert.deepEqual(toggleSeasonDate(["2027-01-10"], "2027-01-10", b), []);
});

test("comfortable layout ends at eight days; compact begins at nine", () => {
  assert.ok(seasonDays("2027-01-01", "2027-01-08").length < COMPACT_SEASON_DAYS);
  assert.equal(seasonDays("2027-01-01", "2027-01-09").length, COMPACT_SEASON_DAYS);
});

test("Saudi weekend view includes only Friday and Saturday, across months and years", () => {
  const days = seasonDays("2026-12-30", "2027-01-10");
  assert.equal(filterSeasonDays(days, "all"), days);
  assert.deepEqual(filterSeasonDays(days, "weekend"), ["2027-01-01", "2027-01-02", "2027-01-08", "2027-01-09"]);
  assert.deepEqual(filterSeasonDays([], "weekend"), []);
});

test("weekend filtering never removes intervening weekdays from the selected range", () => {
  const b = { start: "2027-01-01", end: "2027-01-12", today: "2026-11-29" };
  const selected = selectSeasonRange(selectSeasonRange(empty, "2027-01-02", b), "2027-01-08", b);
  const original = [...selected.dates];
  assert.deepEqual(filterSeasonDays(selected.dates, "weekend"), ["2027-01-02", "2027-01-08"]);
  assert.deepEqual(selected.dates, original);
  assert.equal(selected.dates.length, 7);
  assert.equal(selected.anchor, null);
});
