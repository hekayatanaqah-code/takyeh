import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { AlertCircle, ArrowRight, Building2, CalendarX, MapPin, MessageCircle, RotateCw, Wrench, X } from "lucide-react";
import { useGetMarketplaceSeasons, useSearchMarketplaceSeason, getSearchMarketplaceSeasonQueryKey } from "@workspace/api-client-react";
import type { MarketplaceSeason, MarketplaceSeasonResult } from "@workspace/api-client-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { SeasonDaysCalendar } from "@/components/seasons/SeasonDaysCalendar";
import { selectSeasonRange } from "@/lib/season-day-range";
import { RiyalIcon } from "@/components/icons/RiyalIcon";
import {
  DEFAULT_SEASON_PERIOD, PERIOD_SHORT_LABELS, SEASON_MAX_DATES, SEASON_PERIODS, type SeasonPeriod,
  arNum, buildSeasonEnquiry, dualDate, dualRange, groupContiguousDates,
  propertyDayHref, seasonToday, toggleSeasonDate, whatsappHref,
} from "@/lib/season-selection";

const PERIODS: SeasonPeriod[] = SEASON_PERIODS;

function Price({ value, className = "" }: { value: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {arNum(value)}
      <RiyalIcon className="h-[0.85em] w-[0.85em]" />
    </span>
  );
}

function ResultCard({ result, season, dates, period }: { result: MarketplaceSeasonResult; season: MarketplaceSeason; dates: string[]; period: SeasonPeriod }) {
  const isProperty = result.kind === "property";
  const runs = groupContiguousDates(dates);
  const wa = whatsappHref(result.whatsappNumber, buildSeasonEnquiry({
    seasonName: season.nameAr, itemName: result.name, kind: result.kind, dates, period,
  }));
  const primaryHref = isProperty ? propertyDayHref(result.href, dates[0], period) : result.href;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm sm:flex-row"
      data-testid={`card-season-result-${result.kind}-${result.id}`}
    >
      <div className="relative h-44 shrink-0 bg-secondary sm:h-auto sm:w-48">
        {result.imageUrl ? (
          <img src={result.imageUrl} alt={result.name} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-primary/40">
            {isProperty ? <Building2 className="h-10 w-10" /> : <Wrench className="h-10 w-10" />}
          </div>
        )}
        <span className="absolute top-2 right-2 rounded-full bg-card/95 px-2.5 py-1 text-xs font-bold text-foreground shadow-sm">
          {isProperty ? "مكان" : "خدمة"}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-foreground" data-testid={`text-result-name-${result.id}`}>{result.name}</h3>
            {result.location && (
              <p className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-3.5 w-3.5" />{result.location}</p>
            )}
          </div>
          <div className="text-left">
            {result.price != null ? (
              <div className="inline-flex items-center gap-1.5 text-xl font-extrabold text-primary" data-testid={`text-result-price-${result.id}`}>
                <Price value={result.price} />
                {isProperty && (
                  <span className="text-sm font-bold text-primary/90">- {PERIOD_SHORT_LABELS[period]}</span>
                )}
              </div>
            ) : (
              <span className="text-sm font-semibold text-muted-foreground">السعر عند التواصل</span>
            )}
            <p className="text-xs text-muted-foreground max-w-[16rem]" data-testid={`text-price-description-${result.id}`}>{result.priceDescription}</p>
          </div>
        </div>

        {result.dayPrices.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="السعر لكل يوم">
            {result.dayPrices.map((dp) => {
              const d = dualDate(dp.date);
              return (
                <li key={dp.date} className="rounded-lg bg-secondary/70 px-2.5 py-1.5 text-xs">
                  <span className="font-semibold text-foreground">{d.hijri}</span>
                  <span className="mx-1 text-muted-foreground">·</span>
                  <Price value={dp.price} className="font-bold text-foreground" />
                  {isProperty && <span className="mr-1 font-semibold text-muted-foreground">- {PERIOD_SHORT_LABELS[period]}</span>}
                  {dp.basePrice !== dp.price && (
                    <span className="mr-1 text-muted-foreground line-through"><Price value={dp.basePrice} /></span>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {isProperty && runs.length > 1 && (
          <p className="text-xs text-muted-foreground">الأيام المختارة غير متصلة، لذلك يُعرض كل يوم برابط مستقل ولا تُعامل كحجز واحد متصل.</p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {isProperty ? (
            dates.length > 1 ? (
              dates.map((date) => (
                <Link key={date} href={propertyDayHref(result.href, date, period)} className="rounded-lg border border-primary/30 px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:bg-primary/10" data-testid={`link-property-day-${result.id}-${date}`}>
                  {dualDate(date).hijri}
                </Link>
              ))
            ) : (
              <Link href={primaryHref} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90" data-testid={`link-result-${result.id}`}>
                عرض المكان لهذا اليوم
              </Link>
            )
          ) : (
            <Link href={primaryHref} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90" data-testid={`link-result-${result.id}`}>
              عرض مقدم الخدمة
            </Link>
          )}
          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-[#1f8f5f]/40 px-3 py-2 text-sm font-bold text-[#1f7a52] transition-colors hover:bg-[#1f8f5f]/10" data-testid={`link-whatsapp-${result.id}`}>
              <MessageCircle className="h-4 w-4" />استفسار واتساب
            </a>
          )}
        </div>
      </div>
    </motion.article>
  );
}

function ResultsSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="جارٍ البحث">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex h-40 animate-pulse gap-4 rounded-2xl border border-border bg-card p-4">
          <div className="h-full w-40 rounded-xl bg-secondary" />
          <div className="flex-1 space-y-3"><div className="h-5 w-1/2 rounded bg-secondary" /><div className="h-4 w-1/3 rounded bg-secondary" /><div className="h-8 w-2/3 rounded bg-secondary" /></div>
        </div>
      ))}
    </div>
  );
}

export default function SeasonDetail() {
  const params = useParams();
  const seasonId = Number(params.id);
  const validId = Number.isInteger(seasonId) && seasonId > 0;
  const today = seasonToday();

  const seasonsQuery = useGetMarketplaceSeasons({ query: { staleTime: 0, refetchInterval: 60_000, refetchOnWindowFocus: true } });
  const season = seasonsQuery.data?.find((s) => s.id === seasonId);

  const [dates, setDates] = useState<string[]>([]);
  const [period, setPeriod] = useState<SeasonPeriod>(DEFAULT_SEASON_PERIOD);
  const [mode, setMode] = useState<"hijri" | "gregorian">("hijri");
  const [limitHit, setLimitHit] = useState(false);
  const [selectionMode, setSelectionMode] = useState<"single" | "multiple">("single");
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);
  const [region, setRegion] = useState("");
  const [city, setCity] = useState("");
  const locations = season?.locations ?? [];
  const regions = [...new Set(locations.map(location => location.region))];
  const cities = locations.filter(location => location.region === region).map(location => location.city);
  const validLocation = locations.some(location => location.region === region && location.city === city);
  const searchReady = !!season && validLocation && dates.length > 0 && !(selectionMode === "multiple" && rangeAnchor);

  const start = season?.startDate.slice(0, 10) ?? "";
  const end = season?.endDate.slice(0, 10) ?? "";

  useEffect(() => { setDates([]); setPeriod(DEFAULT_SEASON_PERIOD); setRangeAnchor(null); setLimitHit(false); setRegion(""); setCity(""); setSelectionMode("single"); }, [seasonId]);
  useEffect(() => {
    if (!season) return;
    if (region && !season.locations.some(location => location.region === region)) { setRegion(""); setCity(""); }
    else if (city && !validLocation) setCity("");
  }, [season, region, city, validLocation]);
  useEffect(() => {
    if (start && end) setDates(current => current.filter(date => date >= start && date <= end && date >= today));
    setRangeAnchor(null);
  }, [start, end, today]);

  const searchParams = useMemo(() => ({ dates: dates.join(","), period, region, city }), [dates, period, region, city]);
  const search = useSearchMarketplaceSeason(seasonId, searchParams, {
    query: { enabled: searchReady, queryKey: getSearchMarketplaceSeasonQueryKey(seasonId, searchParams), retry: false, staleTime: 0, refetchInterval: 30_000, refetchOnWindowFocus: true },
  });

  const results = search.data?.results ?? [];
  const properties = results.filter((r) => r.kind === "property");
  const services = results.filter((r) => r.kind === "service");

  const onToggle = (date: string) => {
    if (!season) return;
    if (selectionMode === "multiple") {
      const next = selectSeasonRange({ dates, anchor: rangeAnchor, limitHit }, date, { start, end, today });
      setDates(next.dates); setRangeAnchor(next.anchor); setLimitHit(next.limitHit);
    } else {
      setDates(current => toggleSeasonDate(current, date, { min: start, max: end, today, selectionMode: "single" }));
      setRangeAnchor(null); setLimitHit(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background" dir="rtl">
      <Navbar />
      <main className="flex-1 px-4 py-8 md:py-12">
        <div className="container mx-auto max-w-6xl">
          <Link href="/" className="mb-6 inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-primary" data-testid="link-back-home">
            <ArrowRight className="h-4 w-4" />الرئيسية
          </Link>

          {(!validId || seasonsQuery.isError || (seasonsQuery.isSuccess && !season)) ? (
            <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center" data-testid="state-season-unavailable">
              <CalendarX className="mx-auto h-10 w-10 text-primary/60" />
              <h1 className="mt-3 text-xl font-extrabold">{seasonsQuery.isError ? "تعذر تحميل الموسم" : "هذا الموسم غير متاح حاليًا"}</h1>
              <p className="mt-2 text-sm text-muted-foreground">{seasonsQuery.isError ? "تحقق من الاتصال ثم أعد المحاولة." : "قد يكون الموسم انتهى أو لم تعد له أماكن وخدمات متاحة."}</p>
              {seasonsQuery.isError ? (
                <button type="button" onClick={() => seasonsQuery.refetch()} className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground" data-testid="button-retry-season">
                  <RotateCw className="h-4 w-4" />إعادة المحاولة
                </button>
              ) : (
                <Link href="/" className="mt-5 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground">العودة للرئيسية</Link>
              )}
            </div>
          ) : !season ? (
            <div className="grid gap-6 lg:grid-cols-[22rem_1fr] animate-pulse">
              <div className="h-[30rem] rounded-2xl bg-secondary" />
              <div className="space-y-3"><div className="h-10 w-1/2 rounded bg-secondary" /><div className="h-40 rounded-2xl bg-secondary" /></div>
            </div>
          ) : (
            <>
              <header className="relative mb-8 overflow-hidden rounded-3xl border border-border bg-card p-6 md:p-8">
                <span className="absolute inset-y-0 right-0 w-2" style={{ backgroundColor: season.color }} aria-hidden="true" />
                <span className="pointer-events-none absolute -left-16 -bottom-16 h-56 w-56 rounded-full opacity-10" style={{ backgroundColor: season.color }} aria-hidden="true" />
                <p className="text-sm font-bold text-primary">موسم رسمي</p>
                <h1 className="mt-1 text-3xl md:text-4xl font-extrabold text-foreground" data-testid="text-season-name">{season.nameAr}</h1>
                <p className="mt-3 font-semibold text-foreground">{dualRange(start, end).hijri}</p>
                <p className="text-sm text-muted-foreground">{dualRange(start, end).gregorian}</p>
              </header>

              <div className="grid gap-6 lg:grid-cols-[22rem_1fr] lg:items-start">
                <aside className="space-y-4 lg:sticky lg:top-6">
                  <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
                    <h2 className="text-sm font-bold">١. اختر المنطقة ثم المدينة</h2>
                    <div>
                      <label htmlFor="season-region" className="mb-1 block text-sm font-semibold">المنطقة <span className="text-muted-foreground">(مطلوب)</span></label>
                      <select id="season-region" value={region} required onChange={event => { setRegion(event.target.value); setCity(""); }}
                        className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm" data-testid="select-season-region">
                        <option value="">اختر المنطقة</option>
                        {regions.map(name => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="season-city" className="mb-1 block text-sm font-semibold">المدينة <span className="text-muted-foreground">(مطلوب)</span></label>
                      <select id="season-city" value={city} required disabled={!region} onChange={event => setCity(event.target.value)}
                        className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm disabled:opacity-50" data-testid="select-season-city">
                        <option value="">{region ? "اختر المدينة" : "اختر المنطقة أولاً"}</option>
                        {cities.map(name => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{locations.length
                      ? "تظهر فقط مواقع الأماكن والخدمات المفعّلة لهذا الموسم."
                      : "لا تتوفر حالياً مواقع معتمدة للأماكن والخدمات المشاركة في هذا الموسم."}</p>
                  </div>
                  <div>
                    <h2 className="mb-2 text-sm font-bold text-foreground">٢. اختر أيامك من تقويم الموسم</h2>
                    <div role="radiogroup" aria-label="طريقة اختيار الأيام" className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
                      {(["single", "multiple"] as const).map(value => (
                        <button type="button" role="radio" aria-checked={selectionMode === value} key={value}
                          onClick={() => {
                            if (value === selectionMode) return;
                            setSelectionMode(value); setLimitHit(false);
                            setDates(current => current.slice(0, 1));
                            setRangeAnchor(value === "multiple" ? dates[0] ?? null : null);
                          }}
                          className={`min-h-10 rounded-lg px-2 text-xs font-bold ${selectionMode === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
                          data-testid={`button-selection-${value}`}>{value === "single" ? "يوم واحد" : "تحديد أكثر من يوم"}</button>
                      ))}
                    </div>
                    <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{selectionMode === "single"
                      ? "اختر يوماً واحداً. الضغط على يوم آخر يستبدل الاختيار، وعلى اليوم نفسه يلغي تحديده."
                      : rangeAnchor
                        ? "اختر يوم النهاية؛ ستُحدد كل الأيام بين البداية والنهاية تلقائياً، حتى عبر الشهرين. اضغط البداية نفسها لإلغائها."
                        : "اختر يوم البداية ثم يوم النهاية لتحديد فترة متصلة. بعد اكتمال الفترة، يبدأ الضغط التالي فترة جديدة."}</p>
                    <SeasonDaysCalendar
                      start={start}
                      end={end}
                      today={today}
                      selectedDates={dates}
                      rangeAnchor={rangeAnchor}
                      onSelect={onToggle}
                      mode={mode}
                      onModeChange={setMode}
                      label={`أيام ${season.nameAr}`}
                    />
                    {limitHit && <p role="alert" className="mt-2 text-xs font-semibold text-destructive">الحد الأقصى {arNum(SEASON_MAX_DATES)} يومًا في البحث الواحد.</p>}
                  </div>

                  <div>
                    <h2 className="mb-2 text-sm font-bold text-foreground">٣. فترة المكان</h2>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="فترة المكان">
                      {PERIODS.map((p) => (
                        <button key={p} type="button" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)}
                          className={`min-h-10 rounded-lg px-2 text-xs font-bold transition-colors ${period === p ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                          data-testid={`button-period-${p}`}>
                          {PERIOD_SHORT_LABELS[p]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {dates.length > 0 && (
                    <div className="rounded-2xl border border-border bg-card p-4">
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-sm font-bold">الأيام المختارة ({arNum(dates.length)})</p>
                        <button type="button" onClick={() => { setDates([]); setRangeAnchor(null); setLimitHit(false); }} className="min-h-10 px-2 text-xs font-semibold text-muted-foreground hover:text-destructive" data-testid="button-clear-dates">مسح الكل</button>
                      </div>
                      {selectionMode === "multiple" ? (
                        <p className="text-xs leading-relaxed text-primary" aria-live="polite" data-testid="text-selected-range">
                          {rangeAnchor ? "بداية الفترة: " : "الفترة المختارة: "}
                          {mode === "hijri" ? dualDate(dates[0]).hijri : dualDate(dates[0]).gregorian}
                          {dates.length > 1 && <> — {mode === "hijri" ? dualDate(dates[dates.length - 1]).hijri : dualDate(dates[dates.length - 1]).gregorian}</>}
                          {rangeAnchor && <span className="mt-1 block text-muted-foreground">اختر يوم النهاية لإكمال الفترة.</span>}
                        </p>
                      ) : (
                      <ul className="flex flex-wrap gap-1.5">
                        {dates.map((d) => {
                          const dd = dualDate(d);
                          return (
                            <li key={d}>
                              <button type="button" onClick={() => onToggle(d)} className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/15" aria-label={`إزالة ${dd.hijri}`} data-testid={`button-remove-date-${d}`}>
                                {mode === "hijri" ? dd.hijri : dd.gregorian}<X className="h-3 w-3" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      )}
                    </div>
                  )}
                </aside>

                <section aria-live="polite" aria-label="نتائج الموسم">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-foreground">الفترة المختارة:</span>
                      <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-extrabold text-primary" data-testid="text-selected-period">
                        {PERIOD_SHORT_LABELS[period]}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="تبديل فترة المكان">
                      {PERIODS.map((p) => (
                        <button key={p} type="button" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)}
                          className={`min-h-9 rounded-lg px-3 text-xs font-bold transition-colors ${period === p ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                          data-testid={`button-results-period-${p}`}>
                          {PERIOD_SHORT_LABELS[p]}
                        </button>
                      ))}
                    </div>
                  </div>
                  {!searchReady ? (
                    <div className="rounded-2xl border border-dashed border-border bg-card/60 p-10 text-center" data-testid="state-pick-dates">
                      <p className="text-lg font-extrabold">{!region ? "ابدأ باختيار المنطقة" : !city ? "اختر المدينة التابعة للمنطقة" : rangeAnchor ? "اختر يوم نهاية الفترة" : "اختر يوم الحجز أو الأيام المطلوبة"}</p>
                      <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">حدّد المنطقة والمدينة ويوماً واحداً على الأقل لتظهر الأماكن والخدمات المشاركة والمتاحة في جميع أيامك، بأسعار الموسم لفترة «{PERIOD_SHORT_LABELS[period]}».</p>
                    </div>
                  ) : search.isLoading ? (
                    <ResultsSkeleton />
                  ) : search.isError ? (
                    <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center" data-testid="state-search-error">
                      <AlertCircle className="mx-auto h-8 w-8 text-destructive" />
                      <p className="mt-2 font-bold">تعذر عرض النتائج لهذه الأيام</p>
                      <p className="mt-1 text-sm text-muted-foreground">قد تكون بعض الأيام خارج الموسم أو مضت. عدّل اختيارك أو أعد المحاولة.</p>
                      <button type="button" onClick={() => search.refetch()} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground" data-testid="button-retry-search">
                        <RotateCw className="h-4 w-4" />إعادة المحاولة
                      </button>
                    </div>
                  ) : results.length === 0 ? (
                    <div className="rounded-2xl border border-border bg-card p-10 text-center" data-testid="state-no-results">
                      <CalendarX className="mx-auto h-9 w-9 text-primary/60" />
                      <p className="mt-2 text-lg font-extrabold">لا توجد نتائج متاحة لفترة «{PERIOD_SHORT_LABELS[period]}» في هذه الأيام</p>
                      <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">جرّب التبديل إلى فترة أخرى (مسائي / صباحي / يوم كامل) أو تعديل الأيام المختارة؛ تظهر فقط الأماكن المسعّرة والمتاحة ضمن الموسم للفترة المختارة.</p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      <p className="text-xs text-muted-foreground">الأسعار المعروضة من الملاك للاستعلام فقط ولا تتضمن أي دفع أو حجز مؤكد.</p>
                      {properties.length > 0 && (
                        <div>
                          <h2 className="mb-3 flex items-center gap-2 text-lg font-extrabold"><Building2 className="h-5 w-5 text-primary" />أماكن متاحة ({arNum(properties.length)}) — {PERIOD_SHORT_LABELS[period]}</h2>
                          <div className="space-y-3"><AnimatePresence initial={false}>
                            {properties.map((r) => <ResultCard key={`p-${r.id}`} result={r} season={season} dates={dates} period={period} />)}
                          </AnimatePresence></div>
                        </div>
                      )}
                      {services.length > 0 && (
                        <div>
                          <h2 className="mb-1 flex items-center gap-2 text-lg font-extrabold"><Wrench className="h-5 w-5 text-primary" />خدمات متاحة ({arNum(services.length)})</h2>
                          <p className="mb-3 text-xs text-muted-foreground">سعر الخدمة تقديري لوحدة واحدة من عنصر واحد في كل يوم مختار، والتفاصيل النهائية لدى مقدم الخدمة.</p>
                          <div className="space-y-3"><AnimatePresence initial={false}>
                            {services.map((r) => <ResultCard key={`s-${r.id}`} result={r} season={season} dates={dates} period={period} />)}
                          </AnimatePresence></div>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
