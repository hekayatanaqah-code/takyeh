import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isArabicServiceCategoryName } from "@/lib/serviceCategoryLabel";
import { useServiceSubcategories } from "@/lib/service-subcategories";

type Category = { id: number; key: string; labelAr: string; isActive: boolean };

/** Shown only when the owner typed a category that is not in the approved catalog. */
export function NewServiceCategoryActions({ submissionId, category, categoryLabel, onDone }: {
  submissionId: number; category: string; categoryLabel?: string | null; onDone?: () => void;
}) {
  const qc = useQueryClient();
  const [target, setTarget] = useState("");
  const [sub, setSub] = useState("none");
  const subcategories = useServiceSubcategories(target);
  const isNew = !categoryLabel && isArabicServiceCategoryName(category);
  const api = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/admin`;
  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ["admin", "service-categories"],
    enabled: isNew,
    queryFn: async () => {
      const r = await fetch(`${api}/service-categories`, { credentials: "include" });
      if (!r.ok) throw new Error("فشل تحميل الفئات");
      return r.json();
    },
  });
  const resolve = useMutation({
    mutationFn: async (body: { action: "adopt" } | { action: "link"; categoryKey: string; subcategoryId: number | null }) => {
      const r = await fetch(`${api}/service-submissions/${submissionId}/category`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "تعذر تحديث الفئة");
    },
    onSuccess: async () => {
      await Promise.all([
        ["admin", "provider-submissions"], ["admin", "published-service-providers"], ["admin", "service-categories"],
        ["catalog", "service-categories"], ["admin", "service-subcategories"], ["providers"],
      ].map(queryKey => qc.invalidateQueries({ queryKey })));
      onDone?.();
    },
  });

  if (!isNew) return null;
  return (
    <div className="mt-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-2.5 space-y-2" data-testid={`new-category-${submissionId}`}>
      <span className="inline-block rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-black">فئة جديدة</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={resolve.isPending} className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
          onClick={() => { if (window.confirm(`اعتماد «${category}» كفئة رسمية تظهر في البحث؟`)) resolve.mutate({ action: "adopt" }); }}>
          {resolve.isPending && <Loader2 className="w-3.5 h-3.5 me-1 animate-spin" />}اعتماد كفئة رسمية
        </Button>
        <Select dir="rtl" value={target} onValueChange={value => { setTarget(value); setSub("none"); }}>
          <SelectTrigger className="h-8 w-44 bg-background text-foreground text-xs" aria-label="الفئة الرئيسية"><SelectValue placeholder="ربط بفئة موجودة" /></SelectTrigger>
          <SelectContent>
            {categories.filter(c => c.isActive).map(c => <SelectItem key={c.id} value={c.key}>{c.labelAr}</SelectItem>)}
          </SelectContent>
        </Select>
        {subcategories.length > 0 && (
          <Select dir="rtl" value={sub} onValueChange={setSub}>
            <SelectTrigger className="h-8 w-52 bg-background text-foreground text-xs" aria-label="التصنيف الفرعي"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">بدون تصنيف فرعي</SelectItem>
              {subcategories.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.labelAr}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {target && (
          <Button type="button" size="sm" variant="outline" className="h-8 text-xs text-foreground" disabled={resolve.isPending}
            onClick={() => resolve.mutate({ action: "link", categoryKey: target, subcategoryId: sub === "none" ? null : Number(sub) })}>تأكيد الربط</Button>
        )}
      </div>
      {resolve.isError && <p className="text-xs font-medium text-red-500">{resolve.error.message}</p>}
    </div>
  );
}
