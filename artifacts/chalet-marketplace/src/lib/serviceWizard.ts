import { fromAr } from "./utils";
import { isArabicServiceCategoryName } from "./serviceCategoryLabel";

export const SERVICE_WIZARD_STEPS = [
  { n: 1, label: "معلومات النشاط" },
  { n: 2, label: "الموقع ونطاق الخدمة" },
  { n: 3, label: "المميزات والوسائط" },
  { n: 4, label: "المراجعة والإرسال" },
] as const;
export const SERVICE_WIZARD_TOTAL = SERVICE_WIZARD_STEPS.length;

/** Which step owns each client/server field key. Unknown keys fall back to the final step. */
const FIELD_STEP: Record<string, number> = {
  businessName: 1, category: 1, customCategory: 1, instagramAccount: 1,
  yearsOfExperience: 1, whatsappNumber: 1, pricingUnit: 1, dailyCapacity: 1,
  requiresInsurance: 1, insuranceAmount: 1, descriptionAr: 1,
  region: 2, serviceRegionId: 2, city: 2, serviceCityId: 2, coverageTags: 2,
  customFeatureTags: 3, logoUrl: 3, galleryPhotos: 3, videoUrl: 3, uploads: 3,
  legalAccepted: 4,
};

export function stepForField(field: string): number {
  return FIELD_STEP[field] ?? SERVICE_WIZARD_TOTAL;
}

/** Earliest step that owns any of the given errors, or null when none. */
export function firstErrorStep(errors: Record<string, unknown>): number | null {
  const steps = Object.keys(errors).map(stepForField);
  return steps.length ? Math.min(...steps) : null;
}

export interface ServiceWizardSnapshot {
  businessName: string;
  category: string;
  customCategory: string;
  whatsappNumber: string;
  yearsOfExperience: string;
  pricingUnit: string;
  dailyCapacity: string;
  requiresInsurance: boolean;
  insuranceAmount: string;
  region: string;
  resolvedCity: string;
  cityIsCustom: boolean;
  resolvedCoverageTags: string[];
  galleryUrls: string[]; // "" pending, "error" failed
  galleryUploading: boolean;
  logoPending: boolean;
  videoPending: boolean;
  legalAccepted: boolean;
}

/** Full validation; returns errors keyed by field. Order matches visual order. */
export function validateServiceWizard(s: ServiceWizardSnapshot): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!s.businessName.trim()) errs.businessName = "اسم النشاط مطلوب";
  if (!s.category) errs.category = "يرجى اختيار فئة الخدمة";
  if (s.category === "other" && !s.customCategory.trim()) errs.customCategory = "يرجى كتابة اسم الفئة المخصصة";
  else if (s.category === "other" && !isArabicServiceCategoryName(s.customCategory)) errs.customCategory = "اكتب اسم الفئة بالعربية فقط";
  if (!s.yearsOfExperience) errs.yearsOfExperience = "يرجى إدخال سنوات الخبرة";
  if (!s.whatsappNumber) errs.whatsappNumber = "رقم الواتساب مطلوب";
  else if (!/^05\d{8}$/.test(fromAr(s.whatsappNumber))) errs.whatsappNumber = "أدخل ١٠ أرقام تبدأ بـ ٠٥";
  if (!s.pricingUnit) errs.pricingUnit = "يرجى اختيار وحدة التسعير";
  if (!s.dailyCapacity) errs.dailyCapacity = "يرجى إدخال أقصى عدد حجوزات باليوم";
  else if (Number(s.dailyCapacity) < 1) errs.dailyCapacity = "يجب أن يكون العدد حجزاً واحداً على الأقل";
  if (s.requiresInsurance && (!s.insuranceAmount || Number(s.insuranceAmount) <= 0)) {
    errs.insuranceAmount = "قيمة التأمين مطلوبة ويجب أن تكون أكبر من صفر";
  }

  if (!s.region) errs.region = "يرجى اختيار المنطقة";
  if (!s.resolvedCity) errs.city = s.cityIsCustom ? "يجب إدخال اسم المدينة" : "يرجى اختيار المدينة";
  if (s.resolvedCoverageTags.length === 0) errs.coverageTags = "يرجى إضافة نطاق الخدمة (المناطق التي تخدمها)";

  if (s.galleryUploading || s.galleryUrls.some((u) => u === "")) {
    errs.galleryPhotos = "انتظر اكتمال رفع الصور قبل المتابعة";
  } else {
    const valid = s.galleryUrls.filter((u) => u && u !== "error").length;
    if (valid < 3) errs.galleryPhotos = `يجب رفع 3 صور على الأقل (لديك ${valid} حالياً)`;
  }
  if (s.logoPending) errs.logoUrl = "انتظر انتهاء تحميل الشعار";
  if (s.videoPending) errs.videoUrl = "انتظر انتهاء تحميل الفيديو";

  if (!s.legalAccepted) errs.legalAccepted = "يجب الموافقة على الإقرار القانوني";
  return errs;
}

/** Errors owned by a single step — used before advancing. */
export function validateServiceStep(step: number, s: ServiceWizardSnapshot): Record<string, string> {
  return Object.fromEntries(
    Object.entries(validateServiceWizard(s)).filter(([field]) => stepForField(field) === step),
  );
}
