import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

export type AdminFinanceSection = {
  state: "legacy" | "default_off" | "off" | "trial" | "trial_expired" | "approved";
  visible: boolean;
  trialUsed: boolean;
  trialEndsAt: string | null;
};

const day = (value: string | null) => value
  ? new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Riyadh" }).format(new Date(value))
  : "";

export function financeSectionLabel(section: AdminFinanceSection) {
  switch (section.state) {
    case "approved": return "معتمد — تُضاف رسومه على الاشتراك";
    case "trial": return `تجربة مجانية حتى ${day(section.trialEndsAt)}`;
    case "trial_expired": return "انتهت التجربة — بانتظار الاعتماد";
    case "legacy": return "مفعّل (حساب سابق)";
    default: return section.trialUsed ? "مخفي — استُخدمت التجربة" : "مخفي — لم تُستخدم التجربة";
  }
}

export function OwnerFinanceSectionControl({ ownerId, ownerName, section, canManage, onChanged }: {
  ownerId: string; ownerName: string; section: AdminFinanceSection; canManage: boolean; onChanged: () => void;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");

  async function change(action: "enable" | "disable" | "approve") {
    setSaving(true);
    try {
      const response = await fetch(`${base}/api/admin/owners/${encodeURIComponent(ownerId)}/finance-section`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "تعذّر تحديث القسم المالي");
      toast({ title: "تم تحديث القسم المالي والإداري", description: ownerName });
      onChanged();
    } catch (error) {
      toast({ title: "لم يتم التحديث", description: (error as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-2" data-testid={`finance-section-${ownerId}`}>
      <span className="text-[11px] text-slate-400">الشؤون المالية والإدارية:</span>
      <span className={`text-[11px] font-semibold ${section.state === "approved" ? "text-amber-300" : section.visible ? "text-emerald-300" : "text-slate-400"}`}>
        {financeSectionLabel(section)}
      </span>
      {canManage && (
        <>
          <Switch
            dir="ltr"
            checked={section.visible}
            disabled={saving}
            onCheckedChange={checked => void change(checked ? "enable" : "disable")}
            aria-label={`تفعيل الشؤون المالية والإدارية للمالك ${ownerName}`}
            data-testid={`switch-finance-section-${ownerId}`}
          />
          {section.state !== "approved" && section.state !== "legacy" && (
            <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void change("approve")}
              className="h-7 border-amber-700 text-xs text-amber-300 hover:bg-amber-900/20" data-testid={`button-approve-finance-section-${ownerId}`}>
              اعتماد
            </Button>
          )}
        </>
      )}
    </div>
  );
}
