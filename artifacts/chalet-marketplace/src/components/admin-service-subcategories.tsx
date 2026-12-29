import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toAr } from "@/lib/utils";
import { arabicServiceCategoryLabel } from "@/lib/serviceCategoryLabel";

type Overview = {
  categories: Array<{ key: string; labelAr: string; isActive: boolean }>;
  subcategories: Array<{ id: number; categoryKey: string; labelAr: string; isActive: boolean; serviceCount: number }>;
  services: Array<{ id: number; businessName: string; category: string; subcategoryId: number | null; status: string }>;
};
const STATUS: Record<string, string> = { pending: "قيد المراجعة", approved: "مقبول", rejected: "مرفوض", needs_revision: "يحتاج تعديل" };

export function AdminServiceSubcategories() {
  const qc = useQueryClient();
  const api = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/admin/service-subcategories`;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ id: number; labelAr: string } | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [target, setTarget] = useState("");
  const { data, isLoading, isError, refetch } = useQuery<Overview>({
    queryKey: ["admin", "service-subcategories"],
    queryFn: async () => {
      const r = await fetch(api, { credentials: "include" });
      if (!r.ok) throw new Error();
      return r.json();
    },
  });
  const change = useMutation({
    mutationFn: async ({ path = "", method, body }: { path?: string; method: string; body?: unknown; done?: () => void }) => {
      const r = await fetch(api + path, {
        method, credentials: "include",
        headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "تعذر حفظ التغيير");
    },
    onSuccess: async (_result, variables) => {
      variables.done?.();
      await Promise.all([
        ["admin", "service-subcategories"], ["admin", "published-service-providers"], ["admin", "provider-submissions"],
        ["catalog", "service-subcategories"], ["providers"],
      ].map(queryKey => qc.invalidateQueries({ queryKey })));
    },
  });

  if (isLoading) return <Loader2 className="mx-auto w-6 h-6 animate-spin text-slate-400" />;
  if (isError || !data) return <Button variant="outline" onClick={() => refetch()}>تعذر تحميل التصنيفات، أعد المحاولة</Button>;

  const { categories, subcategories, services } = data;
  const categoryName = (key: string) => arabicServiceCategoryLabel(categories.find(c => c.key === key)?.labelAr ?? key);
  const subName = (id: number | null) => subcategories.find(s => s.id === id)?.labelAr ?? "بدون تصنيف فرعي";
  const move = (categoryKey: string, index: number, step: number) => {
    const ids = subcategories.filter(s => s.categoryKey === categoryKey).map(s => s.id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    change.mutate({ path: "/reorder", method: "PATCH", body: { ids } });
  };

  return (
    <section className="space-y-4" data-testid="admin-subcategories">
      <div>
        <h3 className="text-lg font-bold text-white">التصنيفات الفرعية</h3>
        <p className="text-xs text-slate-400">تعطيل التصنيف يخفيه من البحث والتسجيل ولا يفك ارتباط خدماته.</p>
      </div>
      {change.isError && <p role="alert" className="rounded-lg border border-red-800 bg-red-950/30 p-3 text-sm text-red-300">{change.error.message}</p>}

      {categories.map(category => {
        const rows = subcategories.filter(s => s.categoryKey === category.key);
        const draft = drafts[category.key] ?? "";
        return (
          <div key={category.key} className="rounded-2xl border border-slate-700 bg-slate-800 p-4 space-y-3" data-testid={`subcategory-group-${category.key}`}>
            <p className="font-bold text-amber-300">{categoryName(category.key)}{!category.isActive && <span className="text-xs text-slate-400"> (معطّلة)</span>}</p>
            {rows.length === 0 && <p className="text-xs text-slate-400">لا توجد تصنيفات فرعية بعد.</p>}
            {rows.map((row, index) => (
              <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-900/70 p-2" data-testid={`subcategory-${row.id}`}>
                {editing?.id === row.id ? (
                  <>
                    <Input aria-label="اسم التصنيف" value={editing.labelAr} maxLength={100} onChange={e => setEditing({ id: row.id, labelAr: e.target.value })} className="h-9 flex-1 min-w-40 bg-slate-800 text-white" />
                    <Button size="icon" variant="ghost" aria-label="حفظ الاسم" disabled={change.isPending || !editing.labelAr.trim()}
                      onClick={() => change.mutate({ path: `/${row.id}`, method: "PATCH", body: { labelAr: editing.labelAr }, done: () => setEditing(null) })}><Check className="w-4 h-4 text-emerald-400" /></Button>
                    <Button size="icon" variant="ghost" aria-label="إلغاء" onClick={() => setEditing(null)}><X className="w-4 h-4 text-slate-300" /></Button>
                  </>
                ) : (
                  <>
                    <div className="flex-1 min-w-40">
                      <p className={`text-sm font-semibold ${row.isActive ? "text-white" : "text-slate-500"}`}>{row.labelAr}</p>
                      <p className="text-xs text-slate-400">{toAr(row.serviceCount)} خدمة مرتبطة</p>
                    </div>
                    <Button size="icon" variant="ghost" aria-label={`رفع ${row.labelAr}`} disabled={change.isPending || index === 0} onClick={() => move(category.key, index, -1)}><ArrowUp className="w-4 h-4 text-slate-300" /></Button>
                    <Button size="icon" variant="ghost" aria-label={`خفض ${row.labelAr}`} disabled={change.isPending || index === rows.length - 1} onClick={() => move(category.key, index, 1)}><ArrowDown className="w-4 h-4 text-slate-300" /></Button>
                    <Button size="icon" variant="ghost" aria-label={`تعديل ${row.labelAr}`} onClick={() => setEditing({ id: row.id, labelAr: row.labelAr })}><Pencil className="w-4 h-4 text-slate-300" /></Button>
                    <Switch dir="ltr" aria-label={`تفعيل ${row.labelAr}`} checked={row.isActive} disabled={change.isPending}
                      onCheckedChange={isActive => change.mutate({ path: `/${row.id}`, method: "PATCH", body: { isActive } })} />
                    <Button size="icon" variant="ghost" aria-label={`حذف ${row.labelAr}`} disabled={change.isPending || row.serviceCount > 0}
                      title={row.serviceCount > 0 ? "مرتبط بخدمات: عطّله أو انقلها أولاً" : undefined}
                      onClick={() => { if (window.confirm(`حذف «${row.labelAr}»؟`)) change.mutate({ path: `/${row.id}`, method: "DELETE" }); }}><Trash2 className="w-4 h-4 text-red-400" /></Button>
                  </>
                )}
              </div>
            ))}
            <form className="flex gap-2" onSubmit={e => {
              e.preventDefault();
              if (draft.trim()) change.mutate({ method: "POST", body: { categoryKey: category.key, labelAr: draft }, done: () => setDrafts(d => ({ ...d, [category.key]: "" })) });
            }}>
              <Input aria-label={`تصنيف فرعي جديد في ${categoryName(category.key)}`} placeholder="تصنيف فرعي جديد" value={draft} maxLength={100}
                onChange={e => setDrafts(d => ({ ...d, [category.key]: e.target.value }))} className="h-9 bg-slate-900 text-white" />
              <Button type="submit" size="sm" disabled={change.isPending || !draft.trim()} className="bg-amber-500 text-black hover:bg-amber-600"><Plus className="w-4 h-4 me-1" />إضافة</Button>
            </form>
          </div>
        );
      })}

      <div className="rounded-2xl border border-slate-700 bg-slate-800 p-4 space-y-3" data-testid="subcategory-assign">
        <p className="font-bold text-white">نقل الخدمات بين التصنيفات</p>
        <div className="max-h-72 overflow-y-auto space-y-1">
          {services.map(service => (
            <label key={service.id} className="flex cursor-pointer items-start gap-3 rounded-lg bg-slate-900/70 p-2">
              <Checkbox checked={selected.includes(service.id)} data-testid={`assign-service-${service.id}`}
                onCheckedChange={v => setSelected(ids => v ? [...ids, service.id] : ids.filter(id => id !== service.id))} />
              <span>
                <span className="block text-sm font-semibold text-white">{service.businessName}</span>
                <span className="block text-xs text-slate-400">{categoryName(service.category)} ← {subName(service.subcategoryId)} · {STATUS[service.status] ?? ""}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select dir="rtl" value={target} onValueChange={setTarget}>
            <SelectTrigger aria-label="التصنيف المستهدف" className="w-72 max-w-full bg-slate-900 text-white"><SelectValue placeholder="اختر التصنيف المستهدف" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">إزالة التصنيف الفرعي</SelectItem>
              {subcategories.map(s => <SelectItem key={s.id} value={String(s.id)}>{categoryName(s.categoryKey)} ← {s.labelAr}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button disabled={change.isPending || !selected.length || !target} className="bg-amber-500 text-black hover:bg-amber-600"
            onClick={() => change.mutate({ path: "/assign", method: "POST", body: { submissionIds: selected, subcategoryId: target === "none" ? null : Number(target) }, done: () => { setSelected([]); setTarget(""); } })}>
            نقل المحدد ({toAr(selected.length)})
          </Button>
        </div>
      </div>
    </section>
  );
}
