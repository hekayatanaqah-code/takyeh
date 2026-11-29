import { SEASON_MAX_DATES } from "./season-selection";

export type SeasonCalendarMode = "hijri" | "gregorian";

function dateValue(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const value = Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === date ? value : NaN;
}

/** Enumerate civil days, independently of DST and the visitor's timezone. */
export function seasonDays(start: string, end: string): string[] {
  const first = dateValue(start), last = dateValue(end);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return [];
  return Array.from({ length: Math.floor((last - first) / 86_400_000) + 1 },
    (_, index) => new Date(first + index * 86_400_000).toISOString().slice(0, 10));
}

export function seasonMonthLabel(date: string, mode: SeasonCalendarMode): string {
  return new Intl.DateTimeFormat("ar-SA", {
    calendar: mode === "hijri" ? "islamic-umalqura" : "gregory",
    timeZone: "UTC", month: "long", year: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
}

export type SeasonRangeState = { dates: string[]; anchor: string | null; limitHit: boolean };

/** First click starts a range; second click completes it, in either direction. */
export function selectSeasonRange(
  current: SeasonRangeState, date: string,
  bounds: { start: string; end: string; today: string; limit?: number },
): SeasonRangeState {
  const allowed = (day: string) => Number.isFinite(dateValue(day))
    && day >= bounds.start && day <= bounds.end && day >= bounds.today;
  if (!allowed(date)) return current;
  if (!current.anchor || !allowed(current.anchor)) return { dates: [date], anchor: date, limitHit: false };
  if (date === current.anchor) return { dates: [], anchor: null, limitHit: false };
  const start = date < current.anchor ? date : current.anchor;
  const end = date > current.anchor ? date : current.anchor;
  const length = Math.round((dateValue(end) - dateValue(start)) / 86_400_000) + 1;
  if (length > (bounds.limit ?? SEASON_MAX_DATES)) return { ...current, limitHit: true };
  return { dates: seasonDays(start, end), anchor: null, limitHit: false };
}
