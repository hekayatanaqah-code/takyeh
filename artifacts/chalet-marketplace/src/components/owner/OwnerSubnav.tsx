import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export default function OwnerSubnav({ children, actions, className, label, highContrast = false }: { children: ReactNode; actions?: ReactNode; className?: string; label: string; highContrast?: boolean }) {
  const navigation = (
    <nav
      dir="rtl"
      aria-label={label}
      className={cn(
        "flex w-full min-w-0 max-w-full flex-nowrap overflow-x-auto overscroll-x-contain scroll-smooth motion-reduce:scroll-auto sm:flex-wrap [scrollbar-width:thin] [-webkit-overflow-scrolling:touch] [&>button]:shrink-0 [&>button]:whitespace-nowrap rounded-t-xl bg-primary/5 border-b border-primary/30",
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