import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { toAr } from "@/lib/utils";

/* Ended seasons stay stored; they are only folded away from the active list. */
export function ExpiredSeasons({ count, children }: { count: number; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-border bg-muted/20" data-testid="expired-seasons">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-muted-foreground [&::-webkit-details-marker]:hidden">
        <span>المواسم المنتهية ({toAr(count)})</span>
        <ChevronDown className="w-4 h-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 px-3 pb-3">
        {count ? children : <p className="py-3 text-center text-xs text-muted-foreground">لا توجد مواسم منتهية حالياً</p>}
      </div>
    </details>
  );
}
