/* Pure helpers for the official seasons booking experience. */
export type SeasonPeriod = "morning" | "evening" | "full_day";

export const SEASON_MAX_DATES = 60;

/** A guest abroad must see the same booking day boundary as the Saudi server. */
export function seasonToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

export const DEFAULT_SEASON_PERIOD: SeasonPeriod = "evening";

export const SEASON_PERIODS: SeasonPeriod[] = ["evening", "morning", "full_day"];

export const PERIOD_LABELS: Record<SeasonPeriod, string> = {
  morning: "الفترة الصباحية",
  evening: "الفترة المسائية",
  full_day: "يوم كامل",
};

export const PERIOD_SHORT_LABELS: Record<SeasonPeriod, string> = {
  evening: "مسائي",
  morning: "صباحي",
  full_day: "يوم كامل",
};

export function isSeasonPeriod(v: string | null | undefined): v is SeasonPeriod {
  return v === "morning" || v === "evening" || v === "full_day";
}

/** Toggle one ISO date inside [max(min,today), max]; result stays sorted, unique and capped. */
export function toggleSeasonDate(
  current: string[],
  date: string,
  bounds: { min: string; max: string; today: string; limit?: number; selectionMode?: "single" | "multiple" },
): string[] {
  const limit = bounds.limit ?? SEASON_MAX_DATES;
  const parsed = new Date(`${date}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) return current;
  if (current.includes(date)) return current.filter((d) => d !== date);
  if (date < bounds.min || date > bounds.max || date < bounds.today) return current;
  if (bounds.selectionMode === "single") return [date];
  const next = Array.from(new Set([...current, date])).sort();
  return next.length > limit ? current : next;
}

function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Split selected dates into contiguous runs — non-contiguous dates are never one reservation. */
export function groupContiguousDates(dates: string[]): string[][] {
  const sorted = Array.from(new Set(dates)).sort();
  const runs: string[][] = [];
  for (const d of sorted) {
    const last = runs[runs.length - 1];
    if (last && nextDay(last[last.length - 1]) === d) last.push(d);
    else runs.push([d]);
  }
  return runs;
}

const DIGIT_MAP: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

/** Normalize Arabic/Persian digits and Saudi local formats to 9665XXXXXXXX. Returns "" when unusable. */
export function normalizeSaudiPhone(raw: string | null | undefined): string {
  if (!raw) return "";
  let d = raw.replace(/[٠-٩۰-۹]/g, (c) => DIGIT_MAP[c] ?? c).replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("05") && d.length === 10) d = `966${d.slice(1)}`;
  else if (d.startsWith("5") && d.length === 9) d = `966${d}`;
  return d.length >= 11 ? d : "";
}

/** Property detail link for a single selected day and period. */
export function propertyDayHref(href: string, date: string, period: SeasonPeriod): string {
  const path = href.split("?")[0];
  const params = new URLSearchParams({ date, period });
  return `${path}?${params.toString()}`;
}

const hijriFmt = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", { day: "numeric", month: "long", year: "numeric" });
const gregFmt = new Intl.DateTimeFormat("ar-SA", { day: "numeric", month: "long", year: "numeric", calendar: "gregory" } as Intl.DateTimeFormatOptions);
const weekdayFmt = new Intl.DateTimeFormat("ar-SA", { weekday: "long" });

export function dualDate(date: string): { hijri: string; gregorian: string; weekday: string } {
  const d = new Date(`${date.slice(0, 10)}T12:00:00`);
  return { hijri: hijriFmt.format(d), gregorian: gregFmt.format(d), weekday: weekdayFmt.format(d) };
}

export function dualRange(start: string, end: string): { hijri: string; gregorian: string } {
  const a = dualDate(start);
  const b = dualDate(end);
  return { hijri: `${a.hijri} – ${b.hijri}`, gregorian: `${a.gregorian} – ${b.gregorian}` };
}

export function arNum(n: number): string {
  return new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 }).format(n);
}

/** Clean Arabic enquiry text — explicitly an enquiry, never a reservation or payment. */
export function buildSeasonEnquiry(input: {
  seasonName: string;
  itemName: string;
  kind: "property" | "service";
  dates: string[];
  period: SeasonPeriod;
}): string {
  const runs = groupContiguousDates(input.dates);
  const lines = runs.map((run) => {
    const a = dualDate(run[0]);
    if (run.length === 1) return `- ${a.weekday} ${a.hijri} (${a.gregorian})`;
    const b = dualDate(run[run.length - 1]);
    return `- من ${a.hijri} إلى ${b.hijri} (${a.gregorian} – ${b.gregorian})`;
  });
  return [
    "السلام عليكم،",
    `أستفسر عن توفر ${input.kind === "property" ? "المكان" : "الخدمة"}: ${input.itemName}`,
    `ضمن موسم: ${input.seasonName}`,
    input.kind === "property" ? `الفترة: ${PERIOD_LABELS[input.period]}` : "",
    runs.length > 1 ? "الأيام المطلوبة (أيام منفصلة، كل يوم أو مجموعة على حدة):" : "الأيام المطلوبة:",
    ...lines,
    "هذا استفسار فقط وليس حجزًا مؤكدًا. شكرًا لكم.",
  ].filter(Boolean).join("\n");
}

export function whatsappHref(phone: string, text: string): string {
  const n = normalizeSaudiPhone(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : "";
}
