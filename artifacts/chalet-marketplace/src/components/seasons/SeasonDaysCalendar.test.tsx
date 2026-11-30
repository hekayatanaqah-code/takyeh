import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import assert from "node:assert/strict";
import { SeasonDaysCalendar, SeasonDaysGrid } from "./SeasonDaysCalendar";
import { dualDate } from "../../lib/season-selection";
import { filterSeasonDays, seasonDays } from "../../lib/season-day-range";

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

test("short seasons retain comfortable cards without quick filters", () => {
  const html = render("2027-01-01", "2027-01-08", "hijri");
  assert.ok(html.includes('data-layout="comfortable"'));
  assert.ok(html.includes("min-h-[6.5rem]"));
  assert.ok(!html.includes('data-testid="season-day-filters"'));
  assert.equal((html.match(/data-testid="button-season-day-/g) ?? []).length, 8);
});

test("long seasons use compact responsive cards and bounded scrolling with view filters", () => {
  const html = render("2027-01-01", "2027-01-30", "gregorian");
  assert.ok(html.includes('data-layout="compact"'));
  assert.ok(html.includes("min-h-[5rem]"));
  assert.ok(html.includes("min-[360px]:grid-cols-3"));
  assert.ok(html.includes("max-h-[28rem]"));
  assert.ok(html.includes('data-testid="button-season-filter-all"'));
  assert.ok(html.includes('data-testid="button-season-filter-weekend"'));
  assert.ok(html.includes("الجمعة والسبت"));
  assert.equal((html.match(/data-testid="button-season-day-/g) ?? []).length, 30);
});

test("filtered grid retains month transitions and distinct range endpoints with both full accessible dates", () => {
  const dates = seasonDays("2027-01-29", "2027-02-06");
  const html = renderToStaticMarkup(<SeasonDaysGrid days={filterSeasonDays(dates, "weekend")} compact today="2026-11-29"
    selectedDates={dates} rangeAnchor={null} mode="gregorian" onSelect={() => {}} />);
  assert.equal((html.match(/data-testid="button-season-day-/g) ?? []).length, 4);
  assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 4);
  assert.ok(html.includes('data-testid="season-month-transition-2027-02-05"'));
  assert.ok(html.includes("بداية الفترة"));
  assert.ok(html.includes("نهاية الفترة"));
  for (const date of ["2027-01-29", "2027-02-06"]) {
    const d = dualDate(date);
    assert.ok(html.includes(d.hijri));
    assert.ok(html.includes(d.gregorian));
  }
  assert.ok(!html.includes('data-testid="button-season-day-2027-02-01"'));
});
