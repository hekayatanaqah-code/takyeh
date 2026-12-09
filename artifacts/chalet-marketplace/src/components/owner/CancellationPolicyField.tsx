import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import {
  buildCancellationPolicyValue,
  CANCELLATION_POLICY_PRESETS,
  detectCancellationPreset,
  NON_CANCELLABLE_POLICY_TEXT,
  type CancellationPolicyValue,
  type CancellationPresetKey,
} from "@/lib/cancellationPolicy";

interface CancellationPolicyFieldProps {
  value: {
    cancellationWindowEnabled: boolean;
    cancellationWindowHours?: number | null;
    bookingPolicyText?: string | null;
  };
  onChange: (next: CancellationPolicyValue) => void;
  disabled?: boolean;
}

export function CancellationPolicyField({
  value,
  onChange,
  disabled = false,
}: CancellationPolicyFieldProps) {
  const [preset, setPreset] = useState<CancellationPresetKey>(() => detectCancellationPreset(value));
  const [customText, setCustomText] = useState<string>(() => {
    const detected = detectCancellationPreset(value);
    return detected === "custom" ? (value.bookingPolicyText ?? "") : "";
  });

  useEffect(() => {
    const detected = detectCancellationPreset(value);
    setPreset(detected);
    if (detected === "custom") {
      setCustomText(value.bookingPolicyText ?? "");
    }
  }, [value.cancellationWindowEnabled, value.cancellationWindowHours, value.bookingPolicyText]);

  const handleToggle = (checked: boolean) => {
    const nextPreset = checked ? preset : "free_24h";
    onChange(buildCancellationPolicyValue(checked, nextPreset, customText));
  };

  const handlePresetSelect = (nextPreset: CancellationPresetKey) => {
    setPreset(nextPreset);
    onChange(buildCancellationPolicyValue(true, nextPreset, nextPreset === "custom" ? customText : ""));
  };

  const handleCustomTextChange = (text: string) => {
    setCustomText(text);
    setPreset("custom");
    onChange(buildCancellationPolicyValue(true, "custom", text));
  };

  return (
    <div className="rounded-2xl border border-border bg-muted/25 p-4 space-y-3.5" dir="rtl">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {value.cancellationWindowEnabled ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <p className="text-sm font-bold text-foreground">سياسة إلغاء الحجز</p>
          </div>
          <p className="text-xs text-muted-foreground">
            تظهر هذه السياسة للعميل قبل الحجز وتُدرج تلقائياً ضمن الشروط والعقد الرقمي
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-semibold text-muted-foreground">
            {value.cancellationWindowEnabled ? "إتاحة الإلغاء" : "غير قابل للإلغاء"}
          </span>
          <Switch
            checked={value.cancellationWindowEnabled}
            onCheckedChange={handleToggle}
            disabled={disabled}
            aria-label="تفعيل أو إيقاف إلغاء الحجز"
          />
        </div>
      </div>

      {!value.cancellationWindowEnabled ? (
        <div className="rounded-xl border border-amber-300/60 bg-amber-50/70 dark:bg-amber-950/20 dark:border-amber-800/50 px-3.5 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200">
          سيُحفظ تلقائياً: {NON_CANCELLABLE_POLICY_TEXT}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-foreground">اختر سياسة الإلغاء المناسبة:</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {CANCELLATION_POLICY_PRESETS.map((item) => {
              const active = preset === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => handlePresetSelect(item.key)}
                  className={`rounded-xl border px-3 py-2.5 text-right text-xs font-semibold transition-all ${
                    active
                      ? "border-primary bg-primary/10 text-primary shadow-sm"
                      : "border-border bg-background hover:border-primary/40 text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {preset === "custom" ? (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">اكتب شرط الإلغاء المختصر</label>
              <textarea
                value={customText}
                disabled={disabled}
                onChange={(e) => handleCustomTextChange(e.target.value)}
                placeholder="مثال: يُسترد ٥٠٪ من العربون عند الإلغاء قبل الموعد بـ ٣ أيام على الأقل."
                rows={2}
                maxLength={400}
                className="w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-right resize-none focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-300/60 bg-emerald-50/70 dark:bg-emerald-950/20 dark:border-emerald-800/50 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:text-emerald-200">
              النص المعتمد: {value.bookingPolicyText || CANCELLATION_POLICY_PRESETS[0].text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
