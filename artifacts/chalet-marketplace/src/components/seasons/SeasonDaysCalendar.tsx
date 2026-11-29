import * as React from "react";
import { arNum, dualDate } from "@/lib/season-selection";
import { seasonDays, seasonMonthLabel, type SeasonCalendarMode } from "@/lib/season-day-range";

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
  const selected = new Set(selectedDates);
  return (
    <div className="rounded-2xl border border-border bg-card p-3" dir="rtl" aria-label={label} data-testid="season-days-calendar">
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="طريقة عرض التاريخ">
        {(["hijri", "gregorian"] as const).map(value => (
          <button type="button" role="radio" aria-checked={mode === value} key={value} onClick={() => onModeChange(value)}
            className={`min-h-10 rounded-lg px-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${mode === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
            data-testid={`button-season-calendar-${value}`}>{value === "hijri" ? "هجري" : "ميلادي"}</button>
        ))}
      </div>
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">جميع أيام الموسم بالترتيب، حتى عند امتداده بين شهرين.</p>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="أيام الموسم">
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
                <p className={`col-span-2 flex items-center gap-2 py-1 text-xs font-bold text-primary ${newMonth ? "mt-2 border-t border-dashed border-primary/25 pt-3" : ""}`}
                  data-testid={newMonth ? `season-month-transition-${date}` : "season-first-month"}>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                  {newMonth && <span className="font-normal text-muted-foreground">بداية شهر</span>}
                  {month}
                </p>
              )}
              <button type="button" disabled={date < today} aria-pressed={active} onClick={() => onSelect(date)}
                aria-label={`${display.weekday}، ${display.hijri}، ${display.gregorian}${rangeAnchor === date ? "، بداية الفترة" : ""}`}
                className={`flex min-h-[6.5rem] min-w-0 flex-col items-start justify-center gap-1 rounded-xl border p-2.5 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${active ? endpoint ? "border-primary bg-primary text-primary-foreground" : "border-primary/35 bg-primary/10 text-primary" : "border-border bg-background hover:border-primary/40 hover:bg-secondary/60"}`}
                data-testid={`button-season-day-${date}`}>
                <span className={`text-[11px] ${active && endpoint ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{display.weekday}</span>
                <span className="text-xs font-extrabold leading-relaxed">{mode === "hijri" ? display.hijri : display.gregorian}</span>
                <span className={`text-[11px] leading-relaxed ${active && endpoint ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{mode === "hijri" ? display.gregorian : display.hijri}</span>
                {rangeAnchor === date && <span className="text-[10px] font-bold">بداية الفترة</span>}
              </button>
            </React.Fragment>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">{arNum(days.length)} أيام في الموسم · الأيام الماضية غير قابلة للاختيار.</p>
    </div>
  );
}
