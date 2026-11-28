import { SectionGuideButton, SectionGuidePlacementContext } from "./SectionGuideButton";
import type { GuideActivityScope } from "@/lib/sectionGuideCatalog";
import { ChevronDown, Play } from "lucide-react";

export { SectionGuidePlacementContext } from "./SectionGuideButton";

export function SectionGuideToolbar({ sectionKey, activity, overviewKey, overviewLabel }: {
  sectionKey?: string;
  activity?: GuideActivityScope;
  overviewKey?: string;
  overviewLabel?: string;
}) {
  if (!sectionKey) return null;
  const grouped = Boolean(overviewKey && overviewKey !== sectionKey) || activity === "both";
  const players = <>
    <SectionGuideButton sectionKey={sectionKey} activity={activity} />
    {overviewKey && overviewKey !== sectionKey && (
      <SectionGuideButton sectionKey={overviewKey} activity={activity} label={overviewLabel} />
    )}
  </>;
  return (
    <div data-testid="section-guide-toolbar" className="flex w-auto max-w-[55%] shrink-0 flex-wrap items-center justify-end gap-1.5 [&:not(:has([data-guide-section]))]:hidden" dir="rtl">
      <SectionGuidePlacementContext.Provider value={false}>
        {grouped ? <details className="relative">
          <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg bg-primary/10 px-2.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
            <Play className="h-3 w-3 fill-primary" />
            <span>شروحات القسم</span>
            <ChevronDown className="h-3 w-3" />
          </summary>
          <div className="absolute end-0 top-full z-30 mt-1 flex w-max max-w-[85vw] flex-col items-start gap-2 rounded-xl border border-border bg-background p-2 shadow-lg">
            {players}
          </div>
        </details> : players}
      </SectionGuidePlacementContext.Provider>
    </div>
  );
}
