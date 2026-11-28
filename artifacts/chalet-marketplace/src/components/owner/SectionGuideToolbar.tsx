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
    <div data-testid="section-guide-toolbar" className="mb-4 flex w-full flex-wrap items-center justify-end gap-2 [&:not(:has([data-guide-section]))]:hidden" dir="rtl">
      <SectionGuidePlacementContext.Provider value={false}>
        <SectionGuideButton sectionKey={sectionKey} activity={activity} />
        {overviewKey && overviewKey !== sectionKey && (
          <SectionGuideButton sectionKey={overviewKey} activity={activity} label={overviewLabel} />
        )}
      </SectionGuidePlacementContext.Provider>
    </div>
  );
}
