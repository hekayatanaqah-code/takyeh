import { Calendar, Edit2, Package, ScrollText, Send, Shield, Star, Sunrise, Tag, UserCheck, Zap, type LucideIcon } from "lucide-react";
import OwnerSubnav from "./OwnerSubnav";
import { serviceDashboardTabs, type ServiceCapabilities, type ServiceDashboardTabId } from "@/lib/serviceDashboardTabs";
import { SectionGuideToolbar } from "./SectionGuideToolbar";
import { SERVICE_TAB_GUIDE_KEYS } from "@/lib/sectionGuideCatalog";

const icons = { details: Edit2, catalog: Package, seasons: Sunrise, offers: Tag, reviews: Star, calendar: Calendar, quickSales: Zap, customers: UserCheck, messages: Send, insurance: Shield, digitalContracts: ScrollText } satisfies Record<ServiceDashboardTabId, LucideIcon>;
export function ServiceManagementNavigation({ providers, value, onChange, quickSalesEnabled = false }: {
  providers: ServiceCapabilities[]; value: string; onChange: (value: string) => void; quickSalesEnabled?: boolean;
}) {
  return <div className="space-y-2">
    <OwnerSubnav highContrast label="تبويبات إدارة الخدمة" className="gap-x-1 gap-y-2 pb-2 px-1"
      actions={<SectionGuideToolbar sectionKey={SERVICE_TAB_GUIDE_KEYS[value]} activity="service"
        overviewKey="management" overviewLabel="شرح إدارة الخدمات" />}>
    {serviceDashboardTabs(providers, quickSalesEnabled).map(tab => {
      const Icon = icons[tab.id];
      return <button key={tab.id} type="button" data-testid={`service-tab-${tab.id}`}
        onClick={() => onChange(tab.id)} aria-pressed={value === tab.id}
        className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${value === tab.id ? "border-primary bg-primary/10 text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{tab.label}
      </button>;
    })}
  </OwnerSubnav>
  </div>;
}
