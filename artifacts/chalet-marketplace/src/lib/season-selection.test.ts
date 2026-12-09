import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SEASON_PERIOD, PERIOD_SHORT_LABELS, SEASON_PERIODS,
  toggleSeasonDate, groupContiguousDates, normalizeSaudiPhone, propertyDayHref, buildSeasonEnquiry, seasonToday,
} from "./season-selection";

test("default season period is evening and switcher order is evening, morning, full_day", () => {
  assert.equal(DEFAULT_SEASON_PERIOD, "evening");
  assert.deepEqual(SEASON_PERIODS, ["evening", "morning", "full_day"]);
  assert.deepEqual(SEASON_PERIODS.map(p => PERIOD_SHORT_LABELS[p]), ["مسائي", "صباحي", "يوم كامل"]);
});

const b = { min: "2030-03-01", max: "2030-03-10", today: "2030-03-03" };

test("toggles inside bounds and keeps sorted", () => {
  let s = toggleSeasonDate([], "2030-03-08", b);
  s = toggleSeasonDate(s, "2030-03-04", b);
  assert.deepEqual(s, ["2030-03-04", "2030-03-08"]);
  assert.deepEqual(toggleSeasonDate(s, "2030-03-04", b), ["2030-03-08"]);
});
test("rejects past, out of season and over limit", () => {
  assert.deepEqual(toggleSeasonDate([], "2030-03-02", b), []);
  assert.deepEqual(toggleSeasonDate([], "2030-03-11", b), []);
  assert.deepEqual(toggleSeasonDate(["2030-03-04"], "2030-03-05", { ...b, limit: 1 }), ["2030-03-04"]);
  assert.deepEqual(toggleSeasonDate([], "2030-02-30", { min: "2030-02-01", max: "2030-03-31", today: "2030-02-01" }), []);
});
test("single selection replaces the previous day, toggles off, and keeps valid selection on invalid clicks", () => {
  const bounds = { min: "2030-03-04", max: "2030-03-10", today: "2030-03-04", selectionMode: "single" as const };
  assert.deepEqual(toggleSeasonDate([], "2030-03-04", bounds), ["2030-03-04"]);
  assert.deepEqual(toggleSeasonDate(["2030-03-04"], "2030-03-05", bounds), ["2030-03-05"]);
  assert.deepEqual(toggleSeasonDate(["2030-03-05"], "2030-03-05", bounds), []);
  assert.deepEqual(toggleSeasonDate(["2030-03-05"], "2030-03-11", bounds), ["2030-03-05"]);
});
test("multiple selection explicitly adds and removes non-contiguous days", () => {
  const bounds = { min: "2030-03-04", max: "2030-03-10", today: "2030-03-04", selectionMode: "multiple" as const };
  assert.deepEqual(toggleSeasonDate(["2030-03-04"], "2030-03-07", bounds), ["2030-03-04", "2030-03-07"]);
  assert.deepEqual(toggleSeasonDate(["2030-03-04", "2030-03-07"], "2030-03-04", bounds), ["2030-03-07"]);
});
test("guest and server use the Saudi day boundary", () => {
  assert.equal(seasonToday(new Date("2030-03-03T21:00:00Z")), "2030-03-04");
  assert.equal(seasonToday(new Date("2030-03-03T20:59:59Z")), "2030-03-03");
});
test("groups contiguous runs", () => {
  assert.deepEqual(groupContiguousDates(["2030-03-05", "2030-03-04", "2030-03-08", "2030-02-28", "2030-03-01"]),
    [["2030-02-28", "2030-03-01"], ["2030-03-04", "2030-03-05"], ["2030-03-08"]]);
});
test("normalizes saudi phone", () => {
  assert.equal(normalizeSaudiPhone("٠٥٥١٢٣٤٥٦٧"), "966551234567");
  assert.equal(normalizeSaudiPhone("+966 55 123 4567"), "966551234567");
  assert.equal(normalizeSaudiPhone("00966551234567"), "966551234567");
  assert.equal(normalizeSaudiPhone("551234567"), "966551234567");
  assert.equal(normalizeSaudiPhone("123"), "");
});
test("property href carries a single date and period", () => {
  assert.equal(propertyDayHref("/chalets/7?x=1", "2030-03-04", "evening"), "/chalets/7?date=2030-03-04&period=evening");
});
test("enquiry lists separate runs and no reservation claim", () => {
  const t = buildSeasonEnquiry({ seasonName: "عيد", itemName: "شاليه", kind: "property", dates: ["2030-03-04", "2030-03-08"], period: "full_day" });
  assert.match(t, /أيام منفصلة/);
  assert.match(t, /يوم كامل/);
  assert.match(t, /ليس حجزًا/);
});
