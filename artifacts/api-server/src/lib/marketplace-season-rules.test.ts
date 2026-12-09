import test from "node:test";
import assert from "node:assert/strict";
import { dateOverlapsBooking, isPreviewSeasonFixtureOwner, isSeasonDate, propertyDateBlocked, propertyPeriodConflicts, resolveStrictSeasonPeriodPrice, selectedSeasonDates, serviceDayAvailable } from "./marketplace-season-rules";

const season = { startDate: "2090-01-03", endDate: "2090-01-07" };
test("reserved Preview identities are excluded without filtering genuine owner IDs or Arabic names", () => {
  for (const id of ["preview-season-demo-example", "preview-season-visual-example", "preview-season-test-example"]) {
    assert.equal(isPreviewSeasonFixtureOwner(id), true);
  }
  for (const id of ["owner_123", "genuine-user-uuid", null, undefined]) {
    assert.equal(isPreviewSeasonFixtureOwner(id), false);
  }
});
test("season selection preserves non-consecutive days and includes both boundaries", () => {
  assert.deepEqual(selectedSeasonDates("2090-01-07,2090-01-03", season, "2090-01-02"), ["2090-01-03", "2090-01-07"]);
  assert.deepEqual(selectedSeasonDates("2090-01-07", season, "2090-01-07"), ["2090-01-07"]);
});
test("server rejects past, duplicate, invalid and out-of-season dates", () => {
  assert.equal(isSeasonDate("2090-02-30"), false);
  assert.equal(isSeasonDate("2088-02-29"), true);
  for (const value of ["", "2090-01-02", "2090-01-08", "2090-01-03,2090-01-03", "2090-02-30"]) {
    assert.throws(() => selectedSeasonDates(value, season, "2090-01-03"));
  }
  assert.throws(() => selectedSeasonDates("2090-01-03", season, "2090-01-04"));
  assert.throws(() => selectedSeasonDates(Array(61).fill("2090-01-03").join(","), season, "2090-01-02"));
});
test("booking spans and property periods are checked, not just the availability mirror", () => {
  assert.equal(dateOverlapsBooking("2090-01-05", "2090-01-03", 3), true);
  assert.equal(dateOverlapsBooking("2090-01-06", "2090-01-03", 3), false);
  assert.equal(propertyPeriodConflicts("morning", "evening"), false);
  assert.equal(propertyPeriodConflicts("full_day", "evening"), true);
  assert.equal(propertyPeriodConflicts("morning", null), true);
  const mirror = { periodMorning: true, periodEvening: false, periodFullDay: true };
  assert.equal(propertyDateBlocked(mirror, "evening"), false);
  assert.equal(propertyDateBlocked(mirror, "full_day"), true);
});
test("service capacity includes multi-day appointments and ignores cancellations", () => {
  const appointment = { dateStr: "2090-01-02", duration: "٣", durationUnit: "days", status: "confirmed", cancelledAt: null };
  assert.equal(serviceDayAvailable("2090-01-03", 1, [], [appointment]), false);
  assert.equal(serviceDayAvailable("2090-01-05", 1, [], [appointment]), true);
  assert.equal(serviceDayAvailable("2090-01-03", 2, [], [appointment]), true);
  assert.equal(serviceDayAvailable("2090-01-03", 2, ["2090-01-03"], []), false);
  assert.equal(serviceDayAvailable("2090-01-03", 1, [], [{ ...appointment, status: "cancelled" }]), true);
});
test("hourly service appointments include nights across midnight, without blocking the exclusive end day", () => {
  const appointment = { dateStr: "2090-01-03", startTime: "23:00", duration: "3", durationUnit: "hours", status: "confirmed", cancelledAt: null };
  assert.equal(serviceDayAvailable("2090-01-04", 1, [], [appointment]), false);
  assert.equal(serviceDayAvailable("2090-01-05", 1, [], [appointment]), true);
  assert.equal(serviceDayAvailable("2090-01-04", 1, [], [{ ...appointment, duration: "1" }]), true);
});
test("strict season pricing uses only the owner's recorded season price for the selected period and never falls back", () => {
  const eveningOnlySeason = {
    priceMorning: null,
    priceEvening: "1200",
    priceFullDay: null,
    dailyPrices: { "2090-01-05": { evening: 1500, morning: "" } },
  };
  assert.equal(resolveStrictSeasonPeriodPrice(eveningOnlySeason, "2090-01-03", "evening"), 1200);
  assert.equal(resolveStrictSeasonPeriodPrice(eveningOnlySeason, "2090-01-05", "evening"), 1500);
  assert.equal(resolveStrictSeasonPeriodPrice(eveningOnlySeason, "2090-01-03", "morning"), null);
  assert.equal(resolveStrictSeasonPeriodPrice(eveningOnlySeason, "2090-01-05", "morning"), null);
  assert.equal(resolveStrictSeasonPeriodPrice(eveningOnlySeason, "2090-01-03", "full_day"), null);
  const zeroAndDailyOnly = {
    priceMorning: "0",
    priceEvening: null,
    priceFullDay: null,
    dailyPrices: { "2090-01-04": { fullDay: 2200 } },
  };
  assert.equal(resolveStrictSeasonPeriodPrice(zeroAndDailyOnly, "2090-01-04", "morning"), null);
  assert.equal(resolveStrictSeasonPeriodPrice(zeroAndDailyOnly, "2090-01-04", "evening"), null);
  assert.equal(resolveStrictSeasonPeriodPrice(zeroAndDailyOnly, "2090-01-04", "full_day"), 2200);
  assert.equal(resolveStrictSeasonPeriodPrice(zeroAndDailyOnly, "2090-01-05", "full_day"), null);
});
