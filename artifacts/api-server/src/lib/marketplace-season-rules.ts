export type SeasonPropertyPeriod = "morning" | "evening" | "full_day";

function parsePositiveSeasonPrice(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Resolve a property's season-only price for a given day and period.
 * Returns null if the owner did not set a positive price for that period in the season —
 * NEVER falls back to regular-day base prices.
 */
export function resolveStrictSeasonPeriodPrice(
  season: { dailyPrices: unknown; priceMorning: string | null; priceEvening: string | null; priceFullDay: string | null },
  day: string,
  period: SeasonPropertyPeriod,
): number | null {
  const periodField = period === "morning" ? "priceMorning" : period === "evening" ? "priceEvening" : "priceFullDay";
  const dailyField = period === "full_day" ? "fullDay" : period;
  const daily = season.dailyPrices as Record<string, Record<string, unknown>> | null;
  const dayEntry = daily?.[day];
  const dayOverride = dayEntry?.[dailyField] ?? (period === "full_day" ? dayEntry?.["fullday"] : undefined);
  const special = parsePositiveSeasonPrice(dayOverride);
  if (special != null) return special;
  return parsePositiveSeasonPrice(season[periodField]);
}

/** Reserved for isolated Preview data; never treat it as genuine owner inventory. */
export function isPreviewSeasonFixtureOwner(ownerId: string | null | undefined): boolean {
  return !!ownerId && ownerId.startsWith("preview-season-");
}

export function isSeasonDate(value: string): boolean {
  const date = new Date(`${value}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function selectedSeasonDates(value: string, season: { startDate: string; endDate: string }, today: string): string[] {
  const dates = value.split(",");
  if (!dates.length || dates.length > 60 || new Set(dates).size !== dates.length
    || dates.some(date => !isSeasonDate(date) || date < today || date < season.startDate || date > season.endDate)) {
    throw new Error("اختر من يوم إلى ستين يوماً مختلفاً داخل الموسم، دون تواريخ سابقة");
  }
  return dates.sort();
}

export function dateOverlapsBooking(day: string, start: string, duration: number): boolean {
  const difference = (Date.parse(`${day}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000;
  return difference >= 0 && difference < Math.max(1, duration);
}

export function propertyPeriodConflicts(selected: string, booked: string | null): boolean {
  if (booked === "morning" || booked === "evening") return selected === "full_day" || selected === booked;
  return true;
}

export function propertyDateBlocked(block: { periodMorning: boolean; periodEvening: boolean; periodFullDay: boolean } | undefined, period: string): boolean {
  if (!block) return false;
  return period === "morning" ? block.periodMorning : period === "evening" ? block.periodEvening
    : block.periodFullDay || block.periodMorning || block.periodEvening;
}

export function serviceDayAvailable(day: string, capacity: number | null, blocked: string[], appointments: Array<{
  dateStr: string; startTime?: string | null; duration: string | null; durationUnit: string; status: string; cancelledAt: Date | null;
}>): boolean {
  if (blocked.includes(day)) return false;
  const occupied = appointments.filter(appointment => {
    if (appointment.cancelledAt || appointment.status === "cancelled") return false;
    const amount = Number((appointment.duration ?? "").replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))));
    const time = /^(\d{2}):(\d{2})$/.exec(appointment.startTime ?? "");
    const startMinutes = time ? Number(time[1]) * 60 + Number(time[2]) : 0;
    const duration = !Number.isFinite(amount) || amount <= 0 ? 1
      : appointment.durationUnit === "days" ? Math.max(1, Math.ceil(amount))
      : appointment.durationUnit === "hours" ? Math.max(1, Math.ceil((startMinutes + amount * 60) / 1440)) : 1;
    return dateOverlapsBooking(day, appointment.dateStr, duration);
  }).length;
  return occupied < Math.max(1, capacity ?? 1);
}
