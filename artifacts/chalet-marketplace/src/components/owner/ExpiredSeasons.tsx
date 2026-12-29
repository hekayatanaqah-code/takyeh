import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { toAr } from "@/lib/utils";

/* Ended seasons and offers stay stored; they are only folded away from the active list. */
export function ExpiredSeasons({ count, children, title = "المواسم المنتهية", emptyText = "لا توجد مواسم منتهية حالياً", testId = "expired-seasons" }: {
  count: number; children: ReactNode; title?: string; emptyText?: string; testId?: string;
}) {
  return (
    <details className="group rounded-2xl border border-border bg-muted/20" data-testid={testId}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-muted-foreground [&::-webkit-details-marker]:hidden">
        <span>{title} ({toAr(count)})</span>
        <ChevronDown className="w-4 h-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 px-3 pb-3">
        {count ? children : <p className="py-3 text-center text-xs text-muted-foreground">{emptyText}</p>}
      </div>
    </details>
  );
}
