export const NON_CANCELLABLE_POLICY_TEXT = "لا يتوفر إلغاء للحجز بعد التأكيد (غير قابل للإلغاء)";

export type CancellationPresetKey = "free_24h" | "free_48h" | "free_7d" | "partial_refund" | "custom";

export interface CancellationPolicyPreset {
  key: CancellationPresetKey;
  label: string;
  hours: number | null;
  text: string;
}

export const CANCELLATION_POLICY_PRESETS: CancellationPolicyPreset[] = [
  {
    key: "free_24h",
    label: "إلغاء مجاني قبل ٢٤ ساعة",
    hours: 24,
    text: "إلغاء مجاني قبل الموعد بـ ٢٤ ساعة",
  },
  {
    key: "free_48h",
    label: "إلغاء مجاني قبل ٤٨ ساعة",
    hours: 48,
    text: "إلغاء مجاني قبل الموعد بـ ٤٨ ساعة",
  },
  {
    key: "free_7d",
    label: "إلغاء مجاني قبل ٧ أيام",
    hours: 168,
    text: "إلغاء مجاني قبل الموعد بـ ٧ أيام",
  },
  {
    key: "partial_refund",
    label: "استرداد جزئي",
    hours: null,
    text: "استرداد جزئي وفقاً لوقت الإلغاء قبل الموعد",
  },
  {
    key: "custom",
    label: "شرط مخصص",
    hours: null,
    text: "",
  },
];

export interface CancellationPolicyValue {
  cancellationWindowEnabled: boolean;
  cancellationWindowHours: number | null;
  bookingPolicyText: string;
}

function toArabicDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d);
}

export function detectCancellationPreset(value: {
  cancellationWindowEnabled?: boolean | null;
  cancellationWindowHours?: number | null;
  bookingPolicyText?: string | null;
}): CancellationPresetKey {
  const text = (value.bookingPolicyText ?? "").trim();
  const hours = value.cancellationWindowHours ?? null;

  for (const preset of CANCELLATION_POLICY_PRESETS) {
    if (preset.key !== "custom" && text && text === preset.text) {
      return preset.key;
    }
  }
  if (!text || text === NON_CANCELLABLE_POLICY_TEXT) {
    if (hours === 24) return "free_24h";
    if (hours === 48) return "free_48h";
    if (hours === 168) return "free_7d";
    return "free_24h";
  }
  return "custom";
}

export function buildCancellationPolicyValue(
  enabled: boolean,
  preset: CancellationPresetKey,
  customText = "",
): CancellationPolicyValue {
  if (!enabled) {
    return {
      cancellationWindowEnabled: false,
      cancellationWindowHours: null,
      bookingPolicyText: NON_CANCELLABLE_POLICY_TEXT,
    };
  }
  if (preset === "custom") {
    const trimmed = customText.trim();
    return {
      cancellationWindowEnabled: true,
      cancellationWindowHours: null,
      bookingPolicyText: trimmed || "إلغاء متاح وفق الشروط المتفق عليها مع المالك",
    };
  }
  const match = CANCELLATION_POLICY_PRESETS.find((p) => p.key === preset) ?? CANCELLATION_POLICY_PRESETS[0];
  return {
    cancellationWindowEnabled: true,
    cancellationWindowHours: match.hours,
    bookingPolicyText: match.text,
  };
}

export function formatCancellationPolicySummary(input?: {
  cancellationWindowEnabled?: boolean | null;
  cancellationWindowHours?: number | null;
  bookingPolicyText?: string | null;
} | null): { enabled: boolean; badge: string; text: string } {
  const enabled = Boolean(input?.cancellationWindowEnabled);
  const rawText = (input?.bookingPolicyText ?? "").trim();

  if (!enabled) {
    return {
      enabled: false,
      badge: "غير قابل للإلغاء",
      text: NON_CANCELLABLE_POLICY_TEXT,
    };
  }

  if (rawText && rawText !== NON_CANCELLABLE_POLICY_TEXT) {
    return {
      enabled: true,
      badge: "الإلغاء متاح",
      text: rawText,
    };
  }

  const hours = input?.cancellationWindowHours ?? null;
  const fallbackText =
    hours === 168
      ? "إلغاء مجاني قبل الموعد بـ ٧ أيام"
      : hours && hours > 0
        ? `إلغاء مجاني قبل الموعد بـ ${toArabicDigits(hours)} ساعة`
        : "إلغاء متاح وفق الشروط الموضحة";

  return {
    enabled: true,
    badge: "الإلغاء متاح",
    text: fallbackText,
  };
}
