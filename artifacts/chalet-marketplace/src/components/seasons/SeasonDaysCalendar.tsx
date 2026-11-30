import * as React from "react";
import { arNum, dualDate } from "@/lib/season-selection";
import {
  COMPACT_SEASON_DAYS, filterSeasonDays, seasonDays, seasonMonthLabel, shortSeasonDate,
  type SeasonCalendarMode, type SeasonDayFilter,
} from "@/lib/season-day-range";

interface Props {
  start: string;
  end: string;
  today: string;
  selectedDates: string[];
  rangeAnchor: string | null;
  mode: SeasonCalendarMode;
  onModeChange: (mode: SeasonCalendarMode) => void;
  onSelect: (date: string) => void;
  label: string;
}

/** One season timeline, not separate month views. Never writes or fabricates dates. */
export function SeasonDaysCalendar({ start, end, today, selectedDates, rangeAnchor, mode, onModeChange, onSelect, label }: Props) {
  const days = React.useMemo(() => seasonDays(start, end), [start, end]);
  const compact = days.length >= COMPACT_SEASON_DAYS;
  const [filter, setFilter] = React.useState<SeasonDayFilter>("all");
  React.useEffect(() => { setFilter("all"); }, [start, end]);
  const activeFilter = compact ? filter : "all";
  const visibleDays = React.useMemo(() => filterSeasonDays(days, activeFilter), [days, activeFilter]);
  const hiddenSelected = selectedDates.filter(date => !visibleDays.includes(date)).length;
  return (
    <div className="rounded-2xl border border-border bg-card p-3" dir="rtl" aria-label={label} data-testid="season-days-calendar" data-layout={compact ? "compact" : "comfortable"}>
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="طريقة عرض التاريخ">
        {(["hijri", "gregorian"] as const).map(value => (
          <button type="button" role="radio" aria-checked={mode === value} key={value} onClick={() => onModeChange(value)}
            className={`min-h-10 rounded-lg px-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${mode === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
            data-testid={`button-season-calendar-${value}`}>{value === "hijri" ? "هجري" : "ميلادي"}</button>
        ))}
      </div>
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">جميع أيام الموسم بالترتيب، حتى عند امتداده بين شهرين.</p>
      {compact && (
        <div className="mb-3 space-y-2" data-testid="season-day-filters">
          <div className="flex flex-wrap gap-2" role="group" aria-label="تصفية عرض الأيام">
            {(["all", "weekend"] as const).map(value => (
              <button type="button" key={value} aria-pressed={activeFilter === value} onClick={() => setFilter(value)}
                className={`min-h-10 rounded-full border px-3 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeFilter === value ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-secondary"}`}
                data-testid={`button-season-filter-${value}`}>{value === "all" ? "الكل" : "نهاية الأسبوع"}</button>
            ))}
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">نهاية الأسبوع: الجمعة والسبت. الفلتر للعرض فقط؛ الفترة تشمل كل الأيام بين البداية والنهاية.</p>
          {hiddenSelected > 0 && <p role="status" className="text-[11px] font-semibold leading-relaxed text-primary">
            هناك {arNum(hiddenSelected)} أيام مختارة لا تظهر بهذا الفلتر. اختر «الكل» لمراجعتها.
          </p>}
        </div>
      )}
      <div className={compact ? "max-h-[28rem] overflow-y-auto overscroll-contain rounded-xl p-0.5" : ""}
        role="region" aria-label="قائمة أيام الموسم" tabIndex={compact ? 0 : undefined}>
        <SeasonDaysGrid days={visibleDays} compact={compact} today={today} selectedDates={selectedDates}
          rangeAnchor={rangeAnchor} mode={mode} onSelect={onSelect} />
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground" role="status">
        {activeFilter === "weekend" ? `عرض ${arNum(visibleDays.length)} من ${arNum(days.length)} أيام الموسم` : `${arNum(days.length)} أيام في الموسم`}
        {" · "}الأيام الماضية غير قابلة للاختيار.
        {compact && days.length > 15 && <span className="mt-1 block">مرّر داخل الشبكة لاستعراض بقية الأيام.</span>}
      </p>
    </div>
  );
}

type GridProps = Pick<Props, "today" | "selectedDates" | "rangeAnchor" | "mode" | "onSelect"> & { days: string[]; compact: boolean };

export function SeasonDaysGrid({ days, compact, today, selectedDates, rangeAnchor, mode, onSelect }: GridProps) {
  const selected = new Set(selectedDates);
  return (
      <div className={compact ? "grid grid-cols-2 min-[360px]:grid-cols-3 gap-1.5" : "grid grid-cols-2 gap-2"} role="group" aria-label="أيام الموسم">
        {days.map((date, index) => {
          const display = dualDate(date);
          const month = seasonMonthLabel(date, mode);
          const newMonth = index > 0 && month !== seasonMonthLabel(days[index - 1], mode);
          const active = selected.has(date);
          const first = active && date === selectedDates[0];
          const last = active && date === selectedDates[selectedDates.length - 1];
          const endpoint = first || last;
          return (
            <React.Fragment key={date}>
              {(index === 0 || newMonth) && (
                <p className={`col-span-full flex flex-wrap items-center gap-2 py-1 text-xs font-bold text-primary ${newMonth ? "mt-2 border-t border-dashed border-primary/25 pt-3" : ""}`}
                  data-testid={newMonth ? `season-month-transition-${date}` : "season-first-month"}>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                  {newMonth && <span className="font-normal text-muted-foreground">بداية شهر</span>}
                  {month}
                </p>
              )}
              <button type="button" disabled={date < today} aria-pressed={active} onClick={() => onSelect(date)}
                aria-label={`${display.weekday}، ${display.hijri}، ${display.gregorian}${first ? "، بداية الفترة" : ""}${last && selectedDates.length > 1 ? "، نهاية الفترة" : ""}`}
                className={`flex min-w-0 flex-col items-start justify-center rounded-xl border text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${compact ? "min-h-[5rem] gap-0.5 p-2" : "min-h-[6.5rem] gap-1 p-2.5"} ${active ? endpoint ? "border-primary bg-primary text-primary-foreground" : "border-primary/35 bg-primary/10 text-primary" : "border-border bg-background hover:border-primary/40 hover:bg-secondary/60"}`}
                data-testid={`button-season-day-${date}`}>
                <span className={`text-[11px] ${active && endpoint ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{display.weekday}</span>
                <span className="text-xs font-extrabold leading-relaxed">{compact ? shortSeasonDate(date, mode) : mode === "hijri" ? display.hijri : display.gregorian}</span>
                <span className={`text-[11px] leading-relaxed ${active && endpoint ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{compact ? shortSeasonDate(date, mode === "hijri" ? "gregorian" : "hijri") : mode === "hijri" ? display.gregorian : display.hijri}</span>
                {(rangeAnchor === date || endpoint && selectedDates.length > 1) && <span className="text-[10px] font-bold">{first ? "بداية الفترة" : "نهاية الفترة"}</span>}
              </button>
            </React.Fragment>
          );
        })}
      </div>
  );
}
