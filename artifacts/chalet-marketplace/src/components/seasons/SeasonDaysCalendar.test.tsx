import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import assert from "node:assert/strict";
import { SeasonDaysCalendar } from "./SeasonDaysCalendar";
import { dualDate } from "../../lib/season-selection";

function render(start: string, end: string, mode: "hijri" | "gregorian", selectedDates: string[] = []) {
  return renderToStaticMarkup(<SeasonDaysCalendar start={start} end={end} today="2026-11-29"
    selectedDates={selectedDates} rangeAnchor={null} mode={mode} onModeChange={() => {}} onSelect={() => {}} label="أيام الموسم" />);
}

test("one unified Hijri timeline renders all days and both dates without month navigation", () => {
  const html = render("2027-01-08", "2027-01-16", "hijri");
  assert.equal((html.match(/data-testid="button-season-day-/g) ?? []).length, 9);
  assert.ok(html.includes('data-testid="season-month-transition-2027-01-09"'));
  for (const day of ["2027-01-08", "2027-01-09", "2027-01-16"]) {
    const dates = dualDate(day);
    assert.ok(html.includes(dates.hijri));
    assert.ok(html.includes(dates.gregorian));
  }
  assert.doesNotMatch(html, /الشهر التالي|الشهر السابق/);
});

test("Gregorian mode marks the year/month transition without losing selection", () => {
  const html = render("2026-12-31", "2027-01-02", "gregorian", ["2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.ok(html.includes('data-testid="season-month-transition-2027-01-01"'));
  assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 3);
  assert.equal((html.match(/data-testid="button-season-day-/g) ?? []).length, 3);
});
