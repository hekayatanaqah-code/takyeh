import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DualCalendarPicker } from "./DualCalendarPicker";

test("inline Gregorian calendar starts on the season month, without a selected day", () => {
  const html = renderToStaticMarkup(<DualCalendarPicker inline mode="gregorian" value="" selectedDates={[]}
    initialDate="2090-03-09" minDate="2090-03-09" maxDate="2090-03-13" hideOutOfRangeDays onChange={() => {}} />);
  assert.ok(html.includes("مارس"));
  assert.ok(html.includes("٢٠٩٠"));
});
test("inline Hijri calendar starts on the Hijri month containing the same season start", () => {
  const date = new Date("2090-03-09T12:00:00");
  const month = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", { month: "long" }).format(date);
  const html = renderToStaticMarkup(<DualCalendarPicker inline mode="hijri" value="" selectedDates={[]}
    initialDate="2090-03-09" minDate="2090-03-09" maxDate="2090-03-13" hideOutOfRangeDays onChange={() => {}} />);
  assert.ok(html.includes(month));
});
