import { useEffect, useState } from "react";
import { getGetProviderCatalogItemsQueryKey, useGetProviderCatalogItems } from "@workspace/api-client-react";
import { CheckCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDualDate } from "@/lib/hijri";
import { fromAr, toAr } from "@/lib/utils";
import { parseRule, previewPrice, RULE_LABELS, type RuleType, type SeasonPricing } from "@/lib/serviceSeasonPricing";

type Draft = { type: RuleType | ""; value: string };
const EMPTY: Draft = { type: "", value: "" };
const cleanValue = (value: string) => toAr(fromAr(value).replace("٫", ".").replace(/[^\d.]/g, ""));
const money = (value: number) => toAr(value.toLocaleString("en-US", { maximumFractionDigits: 2 }));

function RuleInputs({ draft, onChange, label, emptyLabel }: { draft: Draft; onChange: (draft: Draft) => void; label: string; emptyLabel: string }) {
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_7rem] gap-2">
    <select dir="rtl" aria-label={`طريقة تسعير ${label}`} value={draft.type}
      onChange={event => onChange({ type: event.target.value as RuleType | "", value: event.target.value ? draft.value : "" })}
      className="h-10 min-w-0 rounded-xl border border-border bg-background px-2 text-sm">
      <option value="">{emptyLabel}</option>
      {Object.entries(RULE_LABELS).map(([type, text]) => <option key={type} value={type}>{text}</option>)}
    </select>
    <Input inputMode="decimal" aria-label={`قيمة ${label}`} placeholder="٠" disabled={!draft.type} value={draft.value}
      onChange={event => onChange({ ...draft, value: cleanValue(event.target.value) })} className="h-10 rounded-xl" />
  </div>;
}

export function ServiceSeasonPricingDialog({ providerId, season, onClose, onSave }: {
  providerId: number;
  season: { name: string; startDate: string; endDate: string; global: boolean; registered: boolean; isActive: boolean; pricing?: SeasonPricing | null };
  onClose: () => void;
  onSave: (pricing: SeasonPricing) => Promise<void>;
}) {
  const catalog = useGetProviderCatalogItems(providerId, { query: { queryKey: getGetProviderCatalogItemsQueryKey(providerId), staleTime: 0 } });
  const items = catalog.data ?? [];
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [quick, setQuick] = useState<Draft>(EMPTY);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDrafts(Object.fromEntries(Object.entries(season.pricing?.items ?? {})
      .map(([id, rule]) => [id, { type: rule.type, value: toAr(String(rule.value)) }])));
    // Load the saved prices once per opening; background refetches must not undo typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = formatDualDate(season.startDate), end = formatDualDate(season.endDate);

  async function save() {
    const pricing: SeasonPricing = { items: {} };
    for (const item of items) {
      const draft = drafts[String(item.id)];
      if (!draft?.type) continue;
      const rule = parseRule(draft.type, draft.value);
      if (!rule || previewPrice(item.price, rule) <= 0) {
        setError(`تحقق من قيمة «${item.name}»: يجب أن يبقى السعر أكبر من صفر، بمنزلتين عشريتين على الأكثر`);
        return;
      }
      pricing.items[String(item.id)] = rule;
    }
    setError(""); setSaving(true);
    try { await onSave(pricing); }
    catch (reason) { setError((reason as Error).message); }
    finally { setSaving(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent dir="rtl" className="max-h-[90dvh] max-w-2xl overflow-y-auto" data-testid="dialog-service-season-pricing">
      <DialogHeader className="text-right">
        <DialogTitle>تخصيص أسعار: {season.name}</DialogTitle>
        <DialogDescription>
          {season.global ? "موسم عام تُدار تواريخه من إدارة المنصة." : "موسم مخصص لهذا النشاط."} السعر خارج الموسم لا يتغير.
        </DialogDescription>
      </DialogHeader>
      <div className="rounded-xl bg-muted/50 p-3 text-sm" data-testid="text-season-dates">
        <p className="font-semibold text-primary">{start.hijri} ← {end.hijri}</p>
        <p className="text-muted-foreground">{start.gregorian} ← {end.gregorian}</p>
      </div>
      {(!season.registered || !season.isActive) && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
        {season.registered ? "الموسم موقوف لهذا النشاط؛ لن تظهر الأسعار للزبائن حتى تفعّله." : "حفظ الأسعار يفعّل هذا الموسم لهذا النشاط."}
      </p>}
      {catalog.isLoading ? <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        : catalog.isError ? <div className="space-y-2 text-center text-sm text-destructive">
          تعذّر تحميل الخدمات والمنتجات <Button size="sm" variant="outline" onClick={() => { void catalog.refetch(); }}>إعادة المحاولة</Button>
        </div>
        : items.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">أضف خدمة أو منتجاً من تبويب «الخدمات/المنتجات» أولاً، ثم خصّص سعره للموسم.</p>
        : <>
          <div className="space-y-2 rounded-xl border border-border p-3">
            <p className="text-sm font-bold">تطبيق سريع على كل الخدمات</p>
            <RuleInputs draft={quick} onChange={setQuick} label="التطبيق السريع" emptyLabel="السعر الأساسي" />
            <Button type="button" variant="outline" size="sm" className="rounded-xl" data-testid="button-apply-all"
              disabled={!!quick.type && !parseRule(quick.type, quick.value)}
              onClick={() => setDrafts(Object.fromEntries(items.map(item => [String(item.id), { ...quick }])))}>
              تطبيق على الكل
            </Button>
            <p className="text-xs text-muted-foreground">يمكنك بعدها تعديل أي خدمة على حدة. العناصر المضافة لاحقاً تبقى بسعرها الأساسي.</p>
          </div>
          <ul className="space-y-3">
            {items.map(item => {
              const draft = drafts[String(item.id)] ?? EMPTY;
              const rule = draft.type ? parseRule(draft.type, draft.value) : null;
              const price = rule ? previewPrice(item.price, rule) : item.price;
              return <li key={item.id} className="space-y-2 rounded-xl border border-border p-3" data-testid={`season-item-${item.id}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="min-w-0 break-words font-semibold">{item.name}</span>
                  <span className="text-xs text-muted-foreground">
                    الأساسي {money(item.price)} ر.س · في الموسم <b className={price > 0 ? "text-primary" : "text-destructive"}>{money(price)} ر.س</b>
                  </span>
                </div>
                <RuleInputs draft={draft} onChange={next => setDrafts(current => ({ ...current, [String(item.id)]: next }))}
                  label={item.name} emptyLabel="السعر الأساسي" />
              </li>;
            })}
          </ul>
        </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={saving} onClick={onClose} className="rounded-xl">إلغاء</Button>
        <Button onClick={() => { void save(); }} disabled={saving || items.length === 0} className="gap-2 rounded-xl" data-testid="button-save-season-pricing">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}حفظ الأسعار
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}
