import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/components/owner/owner-api";
import { useAdminFinance, useServiceErp } from "./OwnerDashboardContexts";
import { guidePlayerSections, resolveGuideActivity, type GuideActivityScope, type GuideSection } from "@/lib/sectionGuideCatalog";
import { sectionGuideQueryOptions } from "@/lib/sectionGuideQuery";
import { SectionGuideLauncher } from "./SectionGuideLauncher";

export const SectionGuideActivityContext = createContext<GuideActivityScope | null>(null);
/** Dashboard owns placement; embedded buttons remain usable outside it. */
export const SectionGuidePlacementContext = createContext(false);

export function SectionGuideButton({ sectionKey, activity, label, overviewKey, overviewLabel }: {
  sectionKey: string; activity?: GuideActivityScope; label?: string; overviewKey?: string; overviewLabel?: string;
}) {
  const managedPlacement = useContext(SectionGuidePlacementContext);
  const context = useContext(SectionGuideActivityContext);
  const { unit } = useAdminFinance();
  const { providerId } = useServiceErp();
  const scope = resolveGuideActivity({ activity, context, providerId, financeType: unit.type });
  if (managedPlacement) return null;
  const sections = guidePlayerSections(sectionKey, scope, overviewKey, overviewLabel);
  return <SectionGuidePlayer key={sections.map(section => section.key).join(",")} sections={sections} label={label} />;
}

function SectionGuidePlayer({ sections, label }: { sections: GuideSection[]; label?: string }) {
  const { data: guides = [], isPending, isError, refetch } = useQuery(sectionGuideQueryOptions(apiFetch));
  return <SectionGuideLauncher sections={sections} videos={guides} label={label}
    loading={isPending} error={isError} onRetry={() => { void refetch(); }} />;
}
