import { Children, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Large, touch-friendly tabs: two columns on phones, even rows on tablets and a single row on desktop. */
export default function OwnerSubnav({ children, actions, className, label, highContrast = false }: { children: ReactNode; actions?: ReactNode; className?: string; label: string; highContrast?: boolean }) {
  const count = Children.toArray(children).length;
  const navigation = (
    <nav
      dir="rtl"
      aria-label={label}
      className={cn(
        "grid w-full min-w-0 max-w-full grid-cols-2 gap-1.5 rounded-2xl border border-primary/20 bg-primary/5 p-1.5 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none",
        count % 5 === 0 ? "sm:grid-cols-5" : count % 3 === 0 ? "sm:grid-cols-3" : "sm:grid-cols-4",
        "[&>button]:min-h-20 [&>button]:min-w-0 [&>button]:flex-col [&>button]:justify-center [&>button]:gap-1.5 [&>button]:whitespace-normal [&>button]:rounded-xl [&>button]:px-1.5 [&>button]:py-3 [&>button]:text-center [&>button]:text-[15px] [&>button]:leading-snug [&>button_svg]:size-6 [&>button_svg]:shrink-0",
        "max-sm:[&>button:last-child:nth-child(odd)]:col-span-2 [&>button:only-child]:col-span-full lg:[&>button:only-child]:w-56",
        highContrast && "bg-gray-100 dark:bg-slate-900 border-gray-200 dark:border-slate-700",
        className,
      )}
    >
      {children}
    </nav>
  );
  return actions ? (
    <div className="flex min-w-0 flex-col gap-2" data-guide-navigation>
      {navigation}
      <div className="flex items-center justify-end px-1 [&:not(:has([data-guide-section]))]:hidden">
        {actions}
      </div>
    </div>
  ) : navigation;
}
