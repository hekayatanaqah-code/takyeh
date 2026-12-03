import { Check } from "lucide-react";
import { SERVICE_WIZARD_STEPS, SERVICE_WIZARD_TOTAL } from "@/lib/serviceWizard";

interface Props {
  step: number;
  errorSteps?: number[];
}

export function ServiceWizardStepper({ step, errorSteps = [] }: Props) {
  return (
    <nav aria-label="خطوات التسجيل" className="mb-2" data-testid="service-wizard-stepper">
      <ol className="flex items-start justify-between mb-3">
        {SERVICE_WIZARD_STEPS.map(({ n, label }) => {
          const done = step > n;
          const active = step === n;
          const hasError = errorSteps.includes(n);
          return (
            <li key={n} className="flex flex-col items-center gap-1.5 flex-1" aria-current={active ? "step" : undefined}>
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold transition-all duration-300 ${
                  hasError
                    ? "bg-red-100 text-red-700 ring-2 ring-red-400 dark:bg-red-900/30 dark:text-red-300"
                    : done
                      ? "bg-primary text-primary-foreground"
                      : active
                        ? "bg-primary text-primary-foreground ring-4 ring-primary/20"
                        : "bg-muted text-muted-foreground"
                }`}
              >
                {done && !hasError ? <Check className="w-4 h-4" /> : n.toLocaleString("ar-SA")}
              </div>
              <span className={`text-[11px] text-center leading-tight hidden sm:block ${active ? "text-primary font-semibold" : done ? "text-primary/70" : "text-muted-foreground"}`}>
                {label}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="sm:hidden text-center text-xs font-semibold text-primary mb-2" data-testid="text-wizard-step-label">
        الخطوة {step.toLocaleString("ar-SA")} من {SERVICE_WIZARD_TOTAL.toLocaleString("ar-SA")}: {SERVICE_WIZARD_STEPS[step - 1]?.label}
      </p>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden" dir="rtl">
        <div
          className="h-full bg-primary transition-all duration-500 rounded-full"
          style={{ width: `${((step - 1) / (SERVICE_WIZARD_TOTAL - 1)) * 100}%` }}
        />
      </div>
    </nav>
  );
}
