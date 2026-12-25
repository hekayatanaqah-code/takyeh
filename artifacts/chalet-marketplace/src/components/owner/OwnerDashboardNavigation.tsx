import { Building2, Briefcase, LockKeyhole, Star } from "lucide-react";
import { Button } from "@/components/ui/button";

export type OwnerDashboardMode = "chalets" | "services" | "admin-finance" | "owner-services";

interface Props {
  mode: OwnerDashboardMode;
  requestsOpen: boolean;
  canSeeChalets: boolean;
  canSeeServices: boolean;
  canAccessFinance: boolean;
  showFinance?: boolean;
  onFinanceLocked?: () => void;
  unreadCount: number;
  onSelect: (mode: OwnerDashboardMode) => void;
}

export default function OwnerDashboardNavigation(p: Props) {
  const items = [
    { mode: "chalets" as const, label: "إدارة عقاراتي", icon: Building2, visible: p.canSeeChalets },
    { mode: "services" as const, label: "إدارة خدماتي", icon: Star, visible: p.canSeeServices },
    { mode: "admin-finance" as const, label: "الشؤون المالية والإدارية", icon: Briefcase, visible: p.showFinance ?? p.canAccessFinance },
  ].filter(item => item.visible);

  // A lone section that is already open needs no switch; it returns as the way back from other views.
  if (!items.length || (items.length === 1 && p.mode === items[0].mode && !p.requestsOpen)) return null;
  return (
    <nav
      aria-label="الأقسام التشغيلية للمالك"
      className="grid w-full min-w-0 grid-flow-col auto-cols-fr gap-1 rounded-2xl border border-border bg-muted/50 p-1 sm:flex sm:w-fit sm:max-w-full"
      data-testid="owner-primary-navigation"
    >
      {items.map(item => {
        const active = p.mode === item.mode && !p.requestsOpen;
        return (
          <Button
            key={item.mode}
            type="button"
            variant={active ? "default" : "ghost"}
            aria-pressed={active}
            className="h-auto min-h-11 min-w-0 gap-2 whitespace-normal rounded-xl px-5 py-2 text-base font-bold [&_svg]:size-5 max-sm:gap-1.5 max-sm:px-1.5 max-sm:text-sm max-sm:[&_svg]:size-4"
            onClick={() => item.mode === "admin-finance" && !p.canAccessFinance ? p.onFinanceLocked?.() : p.onSelect(item.mode)}
            data-testid={`owner-nav-${item.mode}`}
          >
            <item.icon className="shrink-0" />
            {item.label}
            {item.mode === "admin-finance" && !p.canAccessFinance && <LockKeyhole className="shrink-0" aria-label="يتطلب ترقية الباقة" />}
            {item.mode === "admin-finance" && p.canAccessFinance && p.unreadCount > 0 && (
              <span className="shrink-0 rounded-full bg-destructive px-2 text-sm text-destructive-foreground" aria-label={`${p.unreadCount.toLocaleString("ar-SA")} إشعارات غير مقروءة`}>
                {p.unreadCount > 99 ? "٩٩+" : p.unreadCount.toLocaleString("ar-SA")}
              </span>
            )}
          </Button>
        );
      })}
    </nav>
  );
}
