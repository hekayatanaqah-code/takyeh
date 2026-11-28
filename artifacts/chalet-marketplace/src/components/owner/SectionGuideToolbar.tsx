import { SectionGuideButton, SectionGuidePlacementContext } from "./SectionGuideButton";
import type { GuideActivityScope } from "@/lib/sectionGuideCatalog";

export { SectionGuidePlacementContext } from "./SectionGuideButton";

export function SectionGuideToolbar({ sectionKey, activity, overviewKey, overviewLabel }: {
  sectionKey?: string;
  activity?: GuideActivityScope;
  overviewKey?: string;
  overviewLabel?: string;
}) {
  if (!sectionKey) return null;
  return (
    <div data-testid="section-guide-toolbar" className="flex w-auto max-w-[55%] shrink-0 flex-wrap items-center justify-end gap-1.5 [&:not(:has([data-guide-section]))]:hidden" dir="rtl">
      <SectionGuidePlacementContext.Provider value={false}>
        <SectionGuideButton sectionKey={sectionKey} activity={activity}
          overviewKey={overviewKey} overviewLabel={overviewLabel} />
      </SectionGuidePlacementContext.Provider>
    </div>
  );
}
