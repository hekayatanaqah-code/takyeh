import { useEffect } from "react";
import { Link } from "wouter";
import { motion } from "framer-motion";
import { ArrowLeft, Building2, CalendarRange, Wrench } from "lucide-react";
import { useGetMarketplaceSeasons } from "@workspace/api-client-react";
import { arNum, dualRange } from "@/lib/season-selection";
import { resolveHomeSeasonContent } from "@/lib/home-season-content";

/** Official central seasons on Home. Renders nothing at all when no eligible season exists. */
export function HomeSeasonsSection({ settings = {} }: { settings?: Record<string, unknown> }) {
  const content = resolveHomeSeasonContent(settings);
  const { data: seasons, isLoading, isError } = useGetMarketplaceSeasons({ query: { staleTime: 0, refetchInterval: 60_000, refetchOnWindowFocus: true } });
  const list = (seasons ?? []).filter((s) => s.propertyCount + s.serviceCount > 0);
  const hasSeasons = !isLoading && !isError && list.length > 0;
  useEffect(() => {
    if (hasSeasons && window.location.hash === "#home-seasons") {
      document.getElementById("home-seasons")?.scrollIntoView({ block: "start" });
    }
  }, [hasSeasons]);

  if (isLoading || isError || list.length === 0) return null;

  return (
    <section id="home-seasons" className="scroll-mt-20 py-16 md:py-20 px-4" dir="rtl" data-testid="section-home-seasons" aria-labelledby="home-seasons-title">
      <div className="container mx-auto">
        <header className="mb-8 space-y-2 text-right">
          <p className="text-sm font-bold text-primary">{content.badge}</p>
          <h2 id="home-seasons-title" className="text-3xl md:text-4xl font-extrabold text-foreground">{content.title}</h2>
          <p className="max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{content.description}</p>
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((season, i) => {
            const range = dualRange(season.startDate, season.endDate);
            return (
              <motion.div
                key={season.id}
                initial={{ opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.4, delay: Math.min(i, 5) * 0.06 }}
              >
                <Link
                  href={`/seasons/${season.id}`}
                  data-testid={`card-season-${season.id}`}
                  className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-sm transition-shadow hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="absolute inset-y-0 right-0 w-1.5" style={{ backgroundColor: season.color }} aria-hidden="true" />
                  <span className="pointer-events-none absolute -left-10 -top-10 h-32 w-32 rounded-full opacity-[0.12] transition-transform duration-500 group-hover:scale-110" style={{ backgroundColor: season.color }} aria-hidden="true" />
                  <h3 className="text-xl font-extrabold text-foreground">{season.nameAr}</h3>
                  <div className="mt-3 flex items-start gap-2 text-sm">
                    <CalendarRange className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <div>
                      <p className="font-semibold text-foreground">{range.hijri}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{range.gregorian}</p>
                    </div>
                  </div>
                  <div className="mt-5 flex items-center justify-between gap-2 pt-4 border-t border-border/70">
                    <div className="flex flex-wrap gap-2 text-xs font-semibold">
                      {season.propertyCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-secondary-foreground">
                          <Building2 className="h-3.5 w-3.5" />{arNum(season.propertyCount)} مكان
                        </span>
                      )}
                      {season.serviceCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-secondary-foreground">
                          <Wrench className="h-3.5 w-3.5" />{arNum(season.serviceCount)} خدمة
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-primary">
                      اختر أيامك
                      <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-1" />
                    </span>
                  </div>
                </Link>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
