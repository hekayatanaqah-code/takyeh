import { useServiceSubcategories } from "@/lib/service-subcategories";
import { confirmMediaRemoval } from "@/components/confirm-media-removal";
import { useState, useRef, useCallback, useEffect } from "react";
import { fromAr, toAr, registrationPhoneDigits, localRegistrationPhone } from "@/lib/utils";
import { arabicServiceCategoryLabel } from "@/lib/serviceCategoryLabel";
import { CancellationPolicyField } from "@/components/owner/CancellationPolicyField";
import { NON_CANCELLABLE_POLICY_TEXT, type CancellationPolicyValue } from "@/lib/cancellationPolicy";
import {
  SERVICE_WIZARD_TOTAL, firstErrorStep, stepForField, validateServiceStep, validateServiceWizard,
} from "@/lib/serviceWizard";
import { ServiceWizardStepper } from "@/components/service-wizard/ServiceWizardStepper";
import { motion } from "framer-motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  CheckCircle, Phone, Star, Upload, Image as ImageIcon,
  Loader2, X, Building2, MapPin, Video, ShieldCheck, Briefcase,
  Globe, Instagram, ArrowRight, ArrowLeft,
} from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { AddonPaymentModal } from "@/components/AddonPaymentModal";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

const MAX_GALLERY = 10;
const ALL_KINGDOM_COVERAGE = "جميع مناطق المملكة";
const EMPTY_CATALOG: never[] = [];
interface ServiceRegion { id: number; name: string; isActive: boolean }
interface ServiceCity { id: number; name: string; regionId: number; isActive: boolean }

const pricingUnitOptions = [
  { value: "per_day", label: "باليوم" },
  { value: "per_hour", label: "بالساعة" },
  { value: "per_request", label: "بالطلب / بالخدمة" },
];


interface UploadedPhoto {
  url: string;
  name: string;
  preview: string;
}

interface UploadedVideo {
  url: string;
  name: string;
  preview: string;
}

async function uploadCompressed(file: File, type: "image" | "video"): Promise<string | null> {
  try {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("type", type);
    const res = await fetch(`${BASE}/api/storage/uploads/process`, {
      method: "POST",
      body: formData,
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = await res.json() as { url?: string; originalUrl?: string };
    return data.url ?? data.originalUrl ?? null;
  } catch {
    return null;
  }
}

export default function AddServiceProvider() {
  const qc = useQueryClient();
  const { isAuthenticated, login, isLoading: authLoading } = useAuth();
  const [, navigate] = useLocation();
  const editSubmissionId = Number(new URLSearchParams(window.location.search).get("editSubmission") || 0) || null;
  const [showAddonPayment, setShowAddonPayment] = useState(false);
  const [showQuotaAction, setShowQuotaAction] = useState(false);
  const promptedForAddon = useRef(false);

  const { data: planLimits, isLoading: planLimitsLoading, refetch: refetchPlanLimits } = useQuery<{
    active: boolean;
    canSubmitActivities?: boolean;
    serviceLimit: number;
    serviceCount: number;
    extraServicePrice: number | string | null;
  }>({
    queryKey: ["owner", "plan-limits"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/owner/plan-limits`, { credentials: "include" });
      if (!r.ok) throw new Error("تعذّر التحقق من حد الخدمات");
      return r.json();
    },
    enabled: isAuthenticated && !editSubmissionId,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const canRegisterService = planLimits?.active === true || planLimits?.canSubmitActivities === true;
  const serviceLimitReached = !!planLimits &&
    planLimits.serviceCount >= planLimits.serviceLimit;

  useEffect(() => {
    if (editSubmissionId || promptedForAddon.current || !planLimits?.active ||
        !serviceLimitReached || planLimits.extraServicePrice == null) return;
    promptedForAddon.current = true;
    setShowAddonPayment(true);
  }, [editSubmissionId, planLimits, serviceLimitReached]);

  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [customCategory, setCustomCategory] = useState("");

  const [form, setForm] = useState({
    businessName: "",
    category: "",
    city: "",
    descriptionAr: "",
    whatsappNumber: "",
    instagramAccount: "",
    yearsOfExperience: "",
    pricingUnit: "",
    dailyCapacity: "",
    requiresInsurance: false,
    insuranceAmount: "",
  });
  const [cancellationPolicy, setCancellationPolicy] = useState<CancellationPolicyValue>({
    cancellationWindowEnabled: false,
    cancellationWindowHours: null,
    bookingPolicyText: NON_CANCELLABLE_POLICY_TEXT,
  });

  const [logo, setLogo] = useState<UploadedPhoto | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);

  const [gallery, setGallery] = useState<UploadedPhoto[]>([]);
  const [isUploadingGallery, setIsUploadingGallery] = useState(false);

  const [video, setVideo] = useState<UploadedVideo | null>(null);
  const [isUploadingVideo, setIsUploadingVideo] = useState(false);

  const [uploadError, setUploadError] = useState<string | null>(null);

  const [coverageTags, setCoverageTags] = useState<string[]>([]);
  const [coverageAll, setCoverageAll] = useState(false);
  const [coverageRegionAll, setCoverageRegionAll] = useState(false);
  const [showCityRequest, setShowCityRequest] = useState(false);
  const [cityRequestInput, setCityRequestInput] = useState("");
  const [cityRequestSent, setCityRequestSent] = useState(false);
  const [cityRequestPending, setCityRequestPending] = useState(false);
  const [cityRequestError, setCityRequestError] = useState("");

  const [customFeatureTags, setCustomFeatureTags] = useState<string[]>([]);
  const [customFeatureInput, setCustomFeatureInput] = useState("");
  const [showCustomFeature, setShowCustomFeature] = useState(false);

  const [legalAccepted, setLegalAccepted] = useState(false);
  const [subcategoryChoice, setSubcategoryChoice] = useState<number | null>(null);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [regionSelectVal, setRegionSelectVal] = useState("");
  const [citySelectVal, setCitySelectVal] = useState("");
  const [customCity, setCustomCity] = useState("");
  const [initializedSubmissionId, setInitializedSubmissionId] = useState<number | null>(null);

  const { data: serviceCategories = EMPTY_CATALOG } = useQuery<{ id: number; key: string; labelAr: string; emoji: string }[]>({
    queryKey: ["catalog", "service-categories"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/service-categories`, { credentials: "include" });
      if (!r.ok) return [];
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
  });
  const { data: serviceRegions = EMPTY_CATALOG } = useQuery<ServiceRegion[]>({
    queryKey: ["service-locations", "regions"],
    queryFn: async () => { const r = await fetch(`${BASE}/api/service-regions`); return r.ok ? r.json() : []; },
    staleTime: 0,
    refetchOnMount: "always",
  });
  const { data: editingSubmission, isLoading: editingSubmissionLoading } = useQuery<any | null>({
    queryKey: ["my-service-submission", editSubmissionId],
    queryFn: async () => {
      const r = await fetch(`${BASE}/api/providers/my/submissions/${editSubmissionId}`, { credentials: "include" });
      return r.ok ? r.json() : null;
    },
    enabled: !!editSubmissionId,
  });
  // Load the saved region's cities before hydrating; later region changes belong
  // to the user and must never reinitialize the rest of the form.
  const savedRegion = serviceRegions.find((region) => region.id === editingSubmission?.serviceRegionId);
  const cityQueryRegionId = editSubmissionId && initializedSubmissionId !== editSubmissionId
    ? (savedRegion ? String(savedRegion.id) : "")
    : regionSelectVal;
  const { data: serviceCities = EMPTY_CATALOG, isSuccess: serviceCitiesLoaded } = useQuery<ServiceCity[]>({
    queryKey: ["service-locations", "cities", cityQueryRegionId],
    queryFn: async () => { const r = await fetch(`${BASE}/api/service-cities?regionId=${encodeURIComponent(cityQueryRegionId)}`); return r.ok ? r.json() : []; },
    enabled: !!cityQueryRegionId,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const subcategories = useServiceSubcategories(form.category);
  const subcategory = subcategories.find((item) => item.id === subcategoryChoice);

  const otherCategory = serviceCategories.find(
    (category) => category.key === "other" || category.labelAr.trim() === "أخرى",
  );
  const orderedServiceCategories = [
    ...serviceCategories.filter(
      (category) => category.key !== "other" && category.labelAr.trim() !== "أخرى",
    ),
    {
      ...(otherCategory ?? { id: -1, key: "other", labelAr: "أخرى", emoji: "✨" }),
      key: "other",
      labelAr: "أخرى",
      emoji: "✨",
    },
  ];

  const selectedPrimaryCity = citySelectVal === "__other__" ? customCity.trim() : form.city;
  const selectedRegion = serviceRegions.find((region) => String(region.id) === regionSelectVal);
  const regionalCoverage = {
    name: selectedRegion?.name ?? "المنطقة المحلية",
    cities: serviceCities.filter((city) => city.isActive).map((city) => city.name),
  };

  useEffect(() => {
    if (!editSubmissionId || initializedSubmissionId === editSubmissionId ||
        !editingSubmission || serviceCategories.length === 0 || serviceRegions.length === 0) return;
    const submissionCategory = String(editingSubmission.category ?? "");
    const isKnownCategory = serviceCategories.some((category) => category.key === submissionCategory);
    const submissionCity = String(editingSubmission.city ?? "");
    const matchedRegionRecord = serviceRegions.find((region) => region.id === editingSubmission.serviceRegionId);
    const matchedRegion = matchedRegionRecord ? String(matchedRegionRecord.id) : "";
    if (matchedRegion && (cityQueryRegionId !== matchedRegion || !serviceCitiesLoaded)) return;
    const submissionTags = Array.isArray(editingSubmission.coverageTags) ? editingSubmission.coverageTags : [];
    const matchedRegionCities = matchedRegionRecord ? serviceCities.map((city) => city.name) : [];

    setInitializedSubmissionId(editSubmissionId);
    setSubcategoryChoice(editingSubmission.subcategoryId ?? null);
    setForm({
      businessName: editingSubmission.businessName ?? "",
      category: isKnownCategory ? submissionCategory : "other",
      city: matchedRegion && matchedRegionCities.includes(submissionCity) ? submissionCity : "",
      descriptionAr: editingSubmission.descriptionAr ?? "",
      whatsappNumber: localRegistrationPhone(editingSubmission.whatsappNumber ?? ""),
      instagramAccount: editingSubmission.instagramAccount ?? "",
      yearsOfExperience: editingSubmission.yearsOfExperience == null ? "" : String(editingSubmission.yearsOfExperience),
      pricingUnit: editingSubmission.pricingUnit ?? "",
      dailyCapacity: editingSubmission.dailyCapacity == null ? "" : String(editingSubmission.dailyCapacity),
      requiresInsurance: Boolean(editingSubmission.requiresInsurance),
      insuranceAmount: editingSubmission.insuranceAmount == null ? "" : String(editingSubmission.insuranceAmount),
    });
    setCancellationPolicy({
      cancellationWindowEnabled: Boolean(editingSubmission.cancellationWindowEnabled),
      cancellationWindowHours: editingSubmission.cancellationWindowHours ?? null,
      bookingPolicyText: editingSubmission.bookingPolicyText ?? NON_CANCELLABLE_POLICY_TEXT,
    });
    setCustomCategory(isKnownCategory ? "" : arabicServiceCategoryLabel(submissionCategory, ""));
    setRegionSelectVal(matchedRegion);
    setCitySelectVal(matchedRegion && matchedRegionCities.includes(submissionCity) ? submissionCity : "__other__");
    setCustomCity(matchedRegion && matchedRegionCities.includes(submissionCity) ? "" : submissionCity);
    setCoverageTags(submissionTags);
    setCoverageAll(submissionTags.includes(ALL_KINGDOM_COVERAGE));
    setCoverageRegionAll(
      !submissionTags.includes(ALL_KINGDOM_COVERAGE) &&
      matchedRegionCities.length > 0 &&
      matchedRegionCities.every((city) => submissionTags.includes(city)),
    );
    setCustomFeatureTags(Array.isArray(editingSubmission.customFeatureTags) ? editingSubmission.customFeatureTags : []);
    setLogo(editingSubmission.logoUrl ? { url: editingSubmission.logoUrl, name: "الشعار الحالي", preview: editingSubmission.logoUrl } : null);
    setGallery(
      (Array.isArray(editingSubmission.galleryPhotos) ? editingSubmission.galleryPhotos : []).map((url: string, index: number) => ({
        url,
        name: `الصورة الحالية ${index + 1}`,
        preview: url,
      })),
    );
    setVideo(editingSubmission.videoUrl ? { url: editingSubmission.videoUrl, name: "الفيديو الحالي", preview: editingSubmission.videoUrl } : null);
    setLegalAccepted(true);
  }, [editSubmissionId, initializedSubmissionId, editingSubmission, serviceCategories, serviceRegions, serviceCities, cityQueryRegionId, serviceCitiesLoaded]);

  const handleChange = (field: string, value: string | boolean) =>
    setForm((p) => ({ ...p, [field]: value }));

  const handleRegionChange = (region: string) => {
    setRegionSelectVal(region);
    setCitySelectVal("");
    setCustomCity("");
    handleChange("city", "");
    setCoverageAll(false);
    setCoverageRegionAll(false);
    setCoverageTags([]);
  };

  const handleCityChange = (city: string) => {
    setCitySelectVal(city);
    if (city === "__other__") {
      handleChange("city", "");
      if (!coverageAll) {
        setCoverageRegionAll(false);
        setCoverageTags([]);
      }
      return;
    }
    handleChange("city", city);
    if (!coverageAll) {
        setCoverageTags(coverageRegionAll ? regionalCoverage.cities : (city ? [city] : []));
    }
  };

  const handleCustomCityChange = (value: string) => {
    setCustomCity(value);
    if (!coverageAll) {
      const city = value.trim();
      setCoverageTags(coverageRegionAll ? regionalCoverage.cities : (city ? [city] : []));
    }
  };

  const toggleCityTag = (city: string, checked: boolean) => {
    setCoverageAll(false);
    setCoverageRegionAll(false);
    setCoverageTags((prev) => {
      const withoutSpecialTags = prev.filter((t) => t !== ALL_KINGDOM_COVERAGE);
      return checked
        ? [...new Set([...withoutSpecialTags, city])]
        : withoutSpecialTags.filter((t) => t !== city);
    });
  };

  const toggleRegionalCities = (checked: boolean) => {
    setCoverageAll(false);
    setCoverageRegionAll(checked);
    setCoverageTags(checked ? regionalCoverage.cities : (selectedPrimaryCity ? [selectedPrimaryCity] : []));
  };

  const toggleKingdomCoverage = (checked: boolean) => {
    setCoverageAll(checked);
    setCoverageRegionAll(false);
    setCoverageTags(checked ? [ALL_KINGDOM_COVERAGE] : (selectedPrimaryCity ? [selectedPrimaryCity] : []));
  };

  const submitCityRequest = async () => {
    const city = cityRequestInput.trim();
    if (!city || cityRequestPending) return;
    setCityRequestPending(true);
    setCityRequestError("");
    try {
      const response = await fetch(`${BASE}/api/providers/city-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, regionId: regionSelectVal ? Number(regionSelectVal) : undefined }),
        credentials: "include",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "تعذّر إرسال طلب المدينة؛ حاول مجدداً");
      }
      setCityRequestSent(true);
      setCityRequestInput("");
      setShowCityRequest(false);
    } catch (error) {
      setCityRequestError(error instanceof Error && /[\u0600-\u06ff]/.test(error.message)
        ? error.message : "تعذّر إرسال طلب المدينة؛ تحقق من الاتصال وحاول مجدداً");
    } finally {
      setCityRequestPending(false);
    }
  };

  const removeCoverageTag = (tag: string) => {
    setCoverageTags((prev) => { const next = prev.filter((t) => t !== tag); setCoverageAll(false); return next; });
  };

  const addCustomFeature = () => {
    const tag = customFeatureInput.trim();
    if (!tag || customFeatureTags.includes(tag)) { setCustomFeatureInput(""); return; }
    setCustomFeatureTags((prev) => [...prev, tag]);
    setCustomFeatureInput("");
  };

  const removeCustomFeature = (i: number) =>
    setCustomFeatureTags((prev) => prev.filter((_, idx) => idx !== i));

  const handleLogoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (logo && !await confirmMediaRemoval()) return;
    setIsUploadingLogo(true);
    setUploadError(null);
    const preview = URL.createObjectURL(file);
    setLogo({ url: "", name: file.name, preview });
    const url = await uploadCompressed(file, "image");
    if (url) {
      setLogo({ url, name: file.name, preview });
    } else {
      setLogo(logo);
      setUploadError("فشل تحميل الشعار. يرجى المحاولة مرة أخرى.");
    }
    setIsUploadingLogo(false);
  };

  const processGalleryFiles = useCallback(async (files: File[]) => {
    const allowed = files.filter((f) => f.type.startsWith("image/"));
    const remaining = MAX_GALLERY - gallery.length;
    const toUpload = allowed.slice(0, remaining);
    if (toUpload.length === 0) return;

    setIsUploadingGallery(true);
    setUploadError(null);

    const previews = toUpload.map((f) => ({ url: "", name: f.name, preview: URL.createObjectURL(f) }));
    const startIdx = gallery.length;
    setGallery((prev) => [...prev, ...previews]);

    const results = await Promise.all(toUpload.map((f) => uploadCompressed(f, "image")));

    setGallery((prev) => {
      const updated = [...prev];
      results.forEach((url, i) => {
        if (updated[startIdx + i]) {
          updated[startIdx + i] = { ...updated[startIdx + i], url: url ?? "error" };
        }
      });
      return updated;
    });

    const failed = results.filter((r) => !r).length;
    if (failed > 0) setUploadError(`فشل تحميل ${failed} صورة.`);
    setIsUploadingGallery(false);
  }, [gallery.length]);

  const handleGalleryInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      processGalleryFiles(Array.from(e.target.files));
      e.target.value = "";
    }
  };

  const removeGalleryPhoto = async (idx: number) => {
    if (await confirmMediaRemoval()) setGallery((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleVideoInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (video && !await confirmMediaRemoval()) return;
    if (!file.type.startsWith("video/")) {
      setUploadError("يرجى اختيار ملف فيديو صحيح.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setUploadError("حجم الفيديو يتجاوز الحد الأقصى (15MB). يرجى اختيار مقطع أصغر.");
      return;
    }
    setIsUploadingVideo(true);
    setUploadError(null);
    const preview = URL.createObjectURL(file);
    setVideo({ url: "", name: file.name, preview });
    const url = await uploadCompressed(file, "video");
    if (url) {
      setVideo({ url, name: file.name, preview });
    } else {
      setVideo(video);
      setUploadError("فشل تحميل الفيديو. يرجى المحاولة مرة أخرى أو اختيار مقطع أقصر.");
    }
    setIsUploadingVideo(false);
  };

  /* ── Wizard ── */
  const [step, setStep] = useState(1);
  const scrollTop = () => requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));

  const resolveLocation = () => {
    const cityIsCustom = citySelectVal === "__other__";
    const resolvedCity = cityIsCustom ? customCity.trim() : form.city;
    const resolvedCoverageTags = cityIsCustom && resolvedCity && !coverageAll
      ? (coverageRegionAll ? regionalCoverage.cities : [resolvedCity])
      : coverageTags;
    return { cityIsCustom, resolvedCity, resolvedCoverageTags };
  };

  const buildSnapshot = () => {
    const { cityIsCustom, resolvedCity, resolvedCoverageTags } = resolveLocation();
    return {
      ...form,
      customCategory,
      region: regionSelectVal,
      resolvedCity,
      cityIsCustom,
      resolvedCoverageTags,
      galleryUrls: gallery.map((p) => p.url),
      galleryUploading: isUploadingGallery,
      logoPending: isUploadingLogo || (!!logo && !logo.url),
      videoPending: isUploadingVideo || (!!video && !video.url),
      legalAccepted,
    };
  };

  /** Show errors and jump to the earliest step that owns one; inputs stay in parent state. */
  const reportErrors = (errs: Record<string, string>) => {
    setFieldErrors(errs);
    setSubmitError(Object.values(errs)[0] ?? null);
    const target = firstErrorStep(errs);
    if (target != null) setStep(target);
    scrollTop();
  };

  const goNext = () => {
    const errs = validateServiceStep(step, buildSnapshot());
    if (Object.keys(errs).length > 0) { reportErrors(errs); return; }
    setFieldErrors({});
    setSubmitError(null);
    setStep((s) => Math.min(s + 1, SERVICE_WIZARD_TOTAL));
    scrollTop();
  };

  const goBack = () => {
    setStep((s) => Math.max(s - 1, 1));
    scrollTop();
  };

  const errorSteps = [...new Set(Object.keys(fieldErrors).map(stepForField))];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Only the final step submits; an implicit submit on earlier steps advances instead.
    if (step < SERVICE_WIZARD_TOTAL) { goNext(); return; }
    setSubmitError(null);
    setFieldErrors({});
    setShowQuotaAction(false);

    // Existing service submissions remain editable; entitlement is checked
    // only when creating another service.
    if (!editSubmissionId && isAuthenticated && !planLimitsLoading && planLimits) {
      if (!canRegisterService) {
        setSubmitError("انتهى اشتراكك. جدّد الاشتراك قبل إضافة خدمة جديدة.");
        setShowQuotaAction(true);
        return;
      }
      if (serviceLimitReached) {
        setSubmitError("وصلت إلى الحد الأقصى للخدمات في باقتك.");
        setShowQuotaAction(true);
        if (planLimits.extraServicePrice != null) setShowAddonPayment(true);
        return;
      }
    }

    const { resolvedCity, resolvedCoverageTags } = resolveLocation();
    const errs = validateServiceWizard(buildSnapshot());
    if (Object.keys(errs).length > 0) {
      reportErrors(errs);
      return;
    }
    const validGallery = gallery.filter((p) => p.url && p.url !== "error").map((p) => p.url);

    setIsSubmitting(true);
    try {
      const finalCategory = form.category === "other" && customCategory.trim()
        ? customCategory.trim()
        : form.category;

      const payload = {
        businessName: form.businessName.trim(),
        category: finalCategory,
        // Omitted when the saved choice is no longer offered, so the server keeps it.
        subcategoryId: subcategory ? subcategory.id
          : editSubmissionId && subcategoryChoice != null && subcategoryChoice === editingSubmission?.subcategoryId
            && finalCategory === editingSubmission?.category ? undefined : null,
        serviceRegionId: Number(regionSelectVal),
        serviceCityId: serviceCities.find((city) => city.name === resolvedCity)?.id,
        city: resolvedCity,
        descriptionAr: form.descriptionAr.trim() || undefined,
        whatsappNumber: form.whatsappNumber,
        instagramAccount: form.instagramAccount.trim() || null,
        yearsOfExperience: Number(form.yearsOfExperience),
        pricingUnit: form.pricingUnit,
        dailyCapacity: Number(form.dailyCapacity),
        requiresInsurance: form.requiresInsurance,
        insuranceAmount: form.requiresInsurance ? form.insuranceAmount : null,
        logoUrl: logo?.url || undefined,
        galleryPhotos: validGallery,
        videoUrl: video?.url || undefined,
        coverageTags: resolvedCoverageTags,
        customFeatureTags,
        cancellationWindowEnabled: cancellationPolicy.cancellationWindowEnabled,
        cancellationWindowHours: cancellationPolicy.cancellationWindowHours,
        bookingPolicyText: cancellationPolicy.bookingPolicyText,
      };
      const r = await fetch(
        editSubmissionId
          ? `${BASE}/api/providers/my/submissions/${editSubmissionId}`
          : `${BASE}/api/providers/submit`,
        {
        method: editSubmissionId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
        },
      );
      if (!r.ok) {
        const err = await r.json().catch(() => ({})) as any;
        if (err.upgradeRequired) {
          setSubmitError(err.error ?? "تحتاج إلى مساحة إضافية أو ترقية الباقة لإضافة الخدمة.");
          // Keep the form in place and present the current subscription's direct
          // add-on action (or renewal/plan route when the subscription is inactive).
          const refreshed = await refetchPlanLimits();
          const latestLimits = refreshed.data ?? planLimits;
          if (!editSubmissionId && latestLimits?.active && latestLimits.extraServicePrice != null) {
            setShowAddonPayment(true);
          }
          setShowQuotaAction(!editSubmissionId);
          return;
        }
        // Display field-specific errors from the API if available
        if (err.fieldErrors && typeof err.fieldErrors === "object") {
          reportErrors(err.fieldErrors as Record<string, string>);
          setSubmitError(Object.values(err.fieldErrors as Record<string, string>)[0] ?? err.error ?? "فشل إرسال الطلب");
        } else {
          throw new Error(err.error || "فشل إرسال الطلب");
        }
        return;
      }
      void qc.invalidateQueries({ queryKey: ["owner", "profile-btype"] });
      void qc.invalidateQueries({ queryKey: ["owner", "plan-limits"] });
      void qc.invalidateQueries({ queryKey: ["my-service-submissions"] });
      setSubmitted(true);
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : "حدث خطأ. يرجى المحاولة مرة أخرى.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    !isSubmitting &&
    !isUploadingLogo &&
    !isUploadingGallery &&
    !isUploadingVideo &&
    !gallery.some((p) => p.url === "") &&
    !(logo && !logo.url) &&
    !(video && !video.url) &&
    legalAccepted;

  if (authLoading) return null;

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex flex-col bg-background" dir="rtl">
        <Navbar returnToDashboard />
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="text-center max-w-sm">
            <div className="text-6xl mb-4">🔐</div>
            <h2 className="text-2xl font-bold mb-3">يجب تسجيل الدخول أولاً</h2>
            <p className="text-muted-foreground mb-6">لتسجيل خدماتك يجب إنشاء حساب أو تسجيل الدخول.</p>
            <Button onClick={() => login("/add-service-provider")} size="lg" className="w-full">تسجيل الدخول</Button>
          </div>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen flex flex-col bg-background" dir="rtl">
        <Navbar returnToDashboard />
        <div className="flex-1 flex items-center justify-center p-8">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="text-center max-w-md"
          >
            <div className="w-20 h-20 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle className="w-10 h-10 text-green-600" />
            </div>
             <h2 className="text-3xl font-extrabold text-foreground mb-3">{editSubmissionId ? "تم تحديث طلبك!" : "تم إرسال طلبك!"}</h2>
            <p className="text-muted-foreground text-lg mb-2 leading-relaxed">
               {editSubmissionId
                 ? "تم حفظ التعديلات وإعادة الطلب إلى فريق الإدارة للمراجعة."
                 : "سيتم مراجعة خدمتك من قِبل فريق الإدارة خلال 24–48 ساعة."}
            </p>
            <p className="text-muted-foreground text-sm">
              يمكنك متابعة حالة الطلب من لوحة التحكم.
            </p>
            <Button className="mt-8" onClick={() => window.location.href = `${BASE}/dashboard`}>
              الذهاب إلى لوحة التحكم
            </Button>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background" dir="rtl">
      <Navbar returnToDashboard />
      <main className="flex-1 py-10 px-4">
        <div className="container mx-auto max-w-2xl">

          {/* Header */}
          <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="text-center mb-10">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-amber-100 dark:bg-amber-900/30 rounded-2xl mb-4">
               <Briefcase className="w-8 h-8 text-amber-600" />
            </div>
             <h1 className="text-3xl font-extrabold text-foreground mb-2">{editSubmissionId ? "تعديل بيانات خدمتك" : "تسجيل خدمتك"}</h1>
             <p className="text-muted-foreground">{editSubmissionId ? "حدّث بيانات الطلب ثم أعد إرساله للمراجعة" : "أضف خدمتك وابدأ الوصول لعملاء جدد"}</p>
          </motion.div>

          {!editSubmissionId && planLimits && (serviceLimitReached || !canRegisterService) && (
            <div role="status" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <p className="font-semibold">
                {!canRegisterService ? "انتهى اشتراكك" : "وصلت إلى الحد الأقصى للخدمات في باقتك"}
              </p>
              <p className="mt-1">
                {!canRegisterService
                  ? "جدّد الاشتراك لاستعادة صلاحية إضافة الخدمات."
                  : planLimits.extraServicePrice != null
                    ? `يمكنك شراء مساحة خدمة إضافية لمرة واحدة مقابل ${toAr(Number(planLimits.extraServicePrice))} ⃁`
                    : "تحقق من توفر أسعار الإضافات في خطتك الحالية."}
              </p>
              <Button
                type="button"
                size="sm"
                className="mt-3"
                onClick={() => {
                  if (!canRegisterService) navigate("/subscription");
                  else setShowAddonPayment(true);
                }}
              >
                {!canRegisterService
                  ? "تجديد الاشتراك"
                  : "إضافة عقار أو خدمة"}
              </Button>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            noValidate
            onKeyDown={(e) => {
              const t = e.target as HTMLElement;
              if (e.key === "Enter" && t.tagName === "INPUT") e.preventDefault();
            }}
            className="space-y-8"
          >
            <ServiceWizardStepper step={step} errorSteps={errorSteps} />

            {step === 1 && <>

            {/* ── Section 1: Basic Info ────────────────────────────── */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
              className="bg-card border border-border rounded-2xl p-6 space-y-5">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <Building2 className="w-5 h-5 text-primary" />
                معلومات النشاط
              </h2>

              {/* Business Name */}
              <div className="space-y-1.5">
                <Label htmlFor="businessName">اسم النشاط التجاري <span className="text-red-500">*</span></Label>
                <Input
                  id="businessName"
                  value={form.businessName}
                  onChange={(e) => handleChange("businessName", e.target.value)}
                  placeholder="مثال: نطيطات الفرح - بريدة"
                  required
                  className={fieldErrors.businessName ? "border-red-500 ring-1 ring-red-500" : ""}
                />
                {fieldErrors.businessName && (
                  <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.businessName}</p>
                )}
              </div>

              {/* Category, with its custom name directly beneath */}
              <div className="space-y-1.5">
                  <Label>فئة الخدمة <span className="text-red-500">*</span></Label>
                  <Select
                    value={form.category}
                    onValueChange={(v) => { handleChange("category", v); setCustomCategory(""); setSubcategoryChoice(null); }}
                    required
                  >
                    <SelectTrigger className={fieldErrors.category ? "border-red-500 ring-1 ring-red-500" : ""}>
                      <SelectValue placeholder="اختر الفئة" />
                    </SelectTrigger>
                    <SelectContent>
                      {orderedServiceCategories.map((c) => (
                        <SelectItem key={c.key} value={c.key}>{c.emoji} {arabicServiceCategoryLabel(c.labelAr)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.category && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.category}</p>
                  )}
                </div>

              {subcategories.length > 0 && (
                <div className="space-y-1.5">
                  <Label>التخصص / النوع الفرعي <span className="text-xs text-muted-foreground">(اختياري)</span></Label>
                  <Select value={subcategory ? String(subcategory.id) : "none"} onValueChange={(v) => setSubcategoryChoice(v === "none" ? null : Number(v))}>
                    <SelectTrigger data-testid="select-subcategory"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">بدون تحديد</SelectItem>
                      {subcategories.map((item) => <SelectItem key={item.id} value={String(item.id)}>{item.labelAr}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {form.category === "other" && (
                <div className="space-y-1.5">
                  <Label htmlFor="customCategory">
                    اسم الفئة المخصصة <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="customCategory"
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder="مثال: حلويات، ديكورات، نقليات..."
                    autoFocus
                    className={fieldErrors.customCategory ? "border-red-500 ring-1 ring-red-500" : ""}
                  />
                  {fieldErrors.customCategory && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.customCategory}</p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="instagramAccount">
                  حساب إنستقرام <span className="text-muted-foreground font-normal">(اختياري)</span>
                </Label>
                <div className="relative">
                  <Instagram className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                  <Input
                    id="instagramAccount"
                    name="instagramAccount"
                    type="text"
                    dir="ltr"
                    value={form.instagramAccount}
                    onChange={(e) => handleChange("instagramAccount", e.target.value)}
                    placeholder="@your_account"
                    maxLength={200}
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-describedby="instagramAccount-help"
                    aria-invalid={!!fieldErrors.instagramAccount}
                    className={`h-9 pr-10 ${fieldErrors.instagramAccount ? "border-red-500 ring-1 ring-red-500" : ""}`}
                  />
                </div>
                <p id="instagramAccount-help" className="text-sm text-muted-foreground">
                  يمكنك إدخال اسم الحساب أو رابطه، أو ترك الحقل فارغاً.
                </p>
                {fieldErrors.instagramAccount && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{fieldErrors.instagramAccount}</p>}
              </div>

              {/* Years of Experience + WhatsApp */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div className="flex min-w-0 flex-col items-stretch self-start space-y-1.5">
                  <Label htmlFor="experience" className="flex min-h-5 items-center">
                    <span className="flex items-center gap-1.5">
                      <Briefcase className="w-4 h-4 text-muted-foreground" />
                      سنوات الخبرة <span className="text-red-500">*</span>
                    </span>
                  </Label>
                  <Input
                    id="experience"
                    type="text"
                    inputMode="numeric"
                    value={toAr(form.yearsOfExperience)}
                    onChange={(e) => handleChange("yearsOfExperience", fromAr(e.target.value).replace(/[^\d]/g, ""))}
                    placeholder="مثال: ٥"
                    className={`h-9 w-full text-right ${fieldErrors.yearsOfExperience ? "border-red-500 ring-1 ring-red-500" : ""}`}
                    dir="ltr"
                    required
                  />
                  {fieldErrors.yearsOfExperience
                    ? <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.yearsOfExperience}</p>
                    : <p className="text-xs text-muted-foreground">تُعرض للعملاء لبناء الثقة</p>
                  }
                </div>

                <div className="flex min-w-0 flex-col items-stretch self-start space-y-1.5">
                  <Label htmlFor="whatsapp" className="flex min-h-5 items-center">رقم واتساب <span className="text-red-500">*</span></Label>
                  <div className="relative">
                    <Phone className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="whatsapp"
                      type="tel" inputMode="numeric" maxLength={10} pattern="[٠-٩]{10}" dir="rtl"
                      value={toAr(form.whatsappNumber)}
                      onChange={(e) => handleChange("whatsappNumber", registrationPhoneDigits(e.target.value))}
                      placeholder="٠٥xxxxxxxx"
                      className={`h-9 pr-10 ${fieldErrors.whatsappNumber ? "border-red-500 ring-1 ring-red-500" : ""}`}
                      data-no-arabic=""
                      required
                    />
                  </div>
                  {fieldErrors.whatsappNumber && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.whatsappNumber}</p>
                  )}
                </div>
              </div>

              {/* Pricing unit + Daily capacity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div className="flex min-w-0 flex-col items-stretch self-start space-y-1.5">
                  <Label className="flex min-h-5 items-center">وحدة التسعير <span className="text-red-500">*</span></Label>
                  <Select
                    value={form.pricingUnit}
                    onValueChange={(value) => handleChange("pricingUnit", value)}
                    required
                  >
                    <SelectTrigger className={`h-9 ${fieldErrors.pricingUnit ? "border-red-500 ring-1 ring-red-500" : ""}`}>
                      <SelectValue placeholder="اختر وحدة التسعير" />
                    </SelectTrigger>
                    <SelectContent>
                      {pricingUnitOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.pricingUnit && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.pricingUnit}</p>
                  )}
                </div>

                <div className="flex min-w-0 flex-col items-stretch self-start space-y-1.5">
                  <Label htmlFor="dailyCapacity" className="flex min-h-5 items-center">أقصى عدد حجوزات باليوم <span className="text-red-500">*</span></Label>
                  <Input
                    id="dailyCapacity"
                    type="text"
                    inputMode="numeric"
                    value={toAr(form.dailyCapacity)}
                    onChange={(e) => handleChange("dailyCapacity", fromAr(e.target.value).replace(/[^\d]/g, ""))}
                    placeholder="مثال: ١"
                    className={`h-9 w-full text-right ${fieldErrors.dailyCapacity ? "border-red-500 ring-1 ring-red-500" : ""}`}
                    dir="ltr"
                    data-no-arabic=""
                    required
                  />
                  {fieldErrors.dailyCapacity
                    ? <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.dailyCapacity}</p>
                    : <p className="text-xs text-muted-foreground">تحدد عدد الحجوزات المتاحة يومياً</p>
                  }
                </div>
              </div>

              {/* Refundable insurance */}
              <div className={`rounded-2xl border p-4 space-y-3 ${fieldErrors.insuranceAmount ? "border-red-400 bg-red-50/40 dark:bg-red-950/10" : "border-border bg-muted/30"}`}>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <Label className="font-bold">هل تتطلب الخدمة تأميناً مسترداً؟</Label>
                    <p className="text-xs text-muted-foreground mt-1">يُسجّل مع الحجز ويُعاد للعميل بعد إتمام الخدمة دون أضرار.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={form.requiresInsurance ? "default" : "outline"}
                      className="min-w-20 rounded-xl"
                      onClick={() => handleChange("requiresInsurance", true)}
                    >
                      نعم
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={!form.requiresInsurance ? "default" : "outline"}
                      className="min-w-20 rounded-xl"
                      onClick={() => {
                        handleChange("requiresInsurance", false);
                        handleChange("insuranceAmount", "");
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next.insuranceAmount;
                          return next;
                        });
                      }}
                    >
                      لا
                    </Button>
                  </div>
                </div>

                {form.requiresInsurance && (
                  <div className="max-w-sm space-y-1.5">
                    <Label htmlFor="insuranceAmount">قيمة التأمين المسترد (⃁) <span className="text-red-500">*</span></Label>
                    <Input
                      id="insuranceAmount"
                      type="text"
                      inputMode="decimal"
                      value={toAr(form.insuranceAmount)}
                      onChange={(e) => handleChange("insuranceAmount", fromAr(e.target.value).replace(/[^\d.]/g, ""))}
                      placeholder="مثال: ٥٠٠"
                      className={fieldErrors.insuranceAmount ? "border-red-500 ring-1 ring-red-500" : ""}
                      dir="ltr"
                      data-no-arabic=""
                      required
                    />
                    {fieldErrors.insuranceAmount && (
                      <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.insuranceAmount}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Cancellation Policy */}
              <CancellationPolicyField
                value={cancellationPolicy}
                onChange={setCancellationPolicy}
              />

              {/* Description */}
              <div className="space-y-1.5">
                <Label htmlFor="desc">وصف الخدمة</Label>
                <Textarea
                  id="desc"
                  value={form.descriptionAr}
                  onChange={(e) => handleChange("descriptionAr", e.target.value)}
                  placeholder="اكتب وصفاً موجزاً عن خدمتك، ما الذي يميزها؟"
                  rows={4}
                  className="resize-none"
                />
              </div>
            </motion.div>
            </>}

            {step === 2 && <>
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
              className="bg-card border border-border rounded-2xl p-6 space-y-5">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <MapPin className="w-5 h-5 text-primary" />
                موقع النشاط
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>المنطقة <span className="text-red-500">*</span></Label>
                  <Select value={regionSelectVal} onValueChange={handleRegionChange} required>
                    <SelectTrigger className={fieldErrors.region ? "border-red-500 ring-1 ring-red-500" : ""}>
                      <SelectValue placeholder="اختر المنطقة" />
                    </SelectTrigger>
                    <SelectContent>
                      {serviceRegions.filter((region) => region.isActive).map((region) => (
                        <SelectItem key={region.id} value={String(region.id)}>{region.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.region && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.region}</p>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label>المدينة الرئيسية <span className="text-red-500">*</span></Label>
                  <Select value={citySelectVal} onValueChange={handleCityChange} disabled={!regionSelectVal} required>
                    <SelectTrigger className={fieldErrors.city ? "border-red-500 ring-1 ring-red-500" : ""}>
                      <SelectValue placeholder={regionSelectVal ? "اختر المدينة الرئيسية" : "اختر المنطقة أولاً"} />
                    </SelectTrigger>
                    <SelectContent>
                      {serviceCities.filter((city) => city.isActive).map((city) => (
                        <SelectItem key={city.id} value={city.name}>{city.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.city && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.city}</p>
                  )}
                </div>
              </div>
              {citySelectVal === "__other__" && (
                <div className="space-y-1.5">
                  <Label htmlFor="customCity">
                    اسم المدينة المخصصة <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="customCity"
                    placeholder="اكتب اسم المدينة"
                    value={customCity}
                    onChange={(e) => handleCustomCityChange(e.target.value)}
                    className={fieldErrors.city ? "border-red-500 ring-1 ring-red-500" : ""}
                    autoFocus
                  />
                </div>
              )}

            </motion.div>

            {/* ── Section 2: Coverage Tags ─────────────────────────── */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}
              className={`bg-card border rounded-2xl p-6 space-y-4 ${fieldErrors.coverageTags ? "border-red-400 dark:border-red-700" : "border-border"}`}>
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <Globe className="w-5 h-5 text-primary" />
                نطاق الخدمة — نخدمك في <span className="text-[#734f36] text-sm font-semibold">(إلزامي)</span>
              </h2>
              {fieldErrors.coverageTags && (
                <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <X className="w-4 h-4 shrink-0" />{fieldErrors.coverageTags}
                </p>
              )}

              {/* Coverage scope options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className={`flex items-start gap-3 rounded-xl border px-4 py-3 transition-colors ${
                  selectedPrimaryCity && !coverageAll
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card"
                } ${selectedPrimaryCity ? "cursor-pointer hover:bg-primary/5" : "cursor-not-allowed opacity-60"}`}>
                  <Checkbox
                    checked={!!selectedPrimaryCity && !coverageAll && coverageTags.includes(selectedPrimaryCity)}
                    disabled={!selectedPrimaryCity}
                    onCheckedChange={(v) => toggleCityTag(selectedPrimaryCity, !!v)}
                  />
                  <span className="text-sm text-foreground flex flex-col gap-1">
                    <span className="font-semibold flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-primary" />
                      تغطية محلية
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {selectedPrimaryCity ? `خدمة العملاء في ${selectedPrimaryCity}` : "اختر المدينة الرئيسية أولاً"}
                    </span>
                  </span>
                </label>
                <label className={`flex items-start gap-3 cursor-pointer rounded-xl border px-4 py-3 transition-colors ${
                  coverageAll
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card hover:bg-primary/5"
                }`}>
                  <Checkbox
                    checked={coverageAll}
                    onCheckedChange={(v) => toggleKingdomCoverage(!!v)}
                  />
                  <span className="text-sm text-foreground flex flex-col gap-1">
                    <span className="font-semibold flex items-center gap-2">
                      <Globe className="w-4 h-4 text-primary" />
                      تغطية جميع مناطق المملكة
                    </span>
                    <span className="text-xs text-muted-foreground">الوصول لعملاء من جميع أنحاء المملكة</span>
                  </span>
                </label>
              </div>

              {/* Dynamic regional cities */}
              {selectedPrimaryCity ? (
                <div className="space-y-3">
                  <label className={`flex items-center gap-3 cursor-pointer rounded-xl border px-4 py-3 transition-colors ${
                    !coverageAll && coverageRegionAll
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-card hover:border-primary/40 hover:bg-muted"
                  }`}>
                    <Checkbox
                      checked={!coverageAll && coverageRegionAll}
                      onCheckedChange={(v) => toggleRegionalCities(!!v)}
                    />
                    <Globe className="w-4 h-4 shrink-0 text-primary" />
                    <span className="text-sm font-semibold">تغطية جميع مدن {regionalCoverage.name}</span>
                  </label>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {regionalCoverage.cities.map((city) => (
                      <label
                        key={city}
                        className={`flex items-center gap-2.5 cursor-pointer rounded-xl border px-3 py-2.5 text-sm transition-all ${
                          !coverageAll && coverageTags.includes(city)
                            ? "border-primary bg-primary/10 text-primary font-semibold"
                            : "border-border bg-card hover:border-primary/40 hover:bg-muted text-foreground"
                        }`}
                      >
                        <Checkbox
                          checked={!coverageAll && coverageTags.includes(city)}
                          onCheckedChange={(v) => toggleCityTag(city, !!v)}
                        />
                        <MapPin className="w-3.5 h-3.5 shrink-0 opacity-70" />
                        {city}
                      </label>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground px-1">ستظهر مدن المنطقة هنا تلقائياً بعد اختيار المدينة الرئيسية.</p>
              )}

              {/* Request new city */}
              <div className="pt-1 border-t border-border">
                {!showCityRequest && !cityRequestSent && (
                  <button
                    type="button"
                    onClick={() => setShowCityRequest(true)}
                    className="text-xs text-primary underline underline-offset-2 hover:text-primary/80 transition-colors"
                  >
                    + طلب إضافة مدينة غير مدرجة
                  </button>
                )}
                {cityRequestSent && (
                  <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1.5">
                    ✓ تم إرسال طلبك للإدارة وسيتم مراجعته
                  </p>
                )}
                {showCityRequest && (
                  <div className="flex gap-2 items-center mt-2">
                    <Input
                      type="text"
                      placeholder="اسم المدينة المطلوبة"
                      value={cityRequestInput}
                      maxLength={100}
                      disabled={cityRequestPending}
                      onChange={(e) => setCityRequestInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitCityRequest(); } }}
                      className="h-9 text-sm flex-1"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={submitCityRequest}
                      disabled={cityRequestInput.trim().length < 2 || cityRequestPending}
                      className="h-9 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-40 transition-colors shrink-0"
                    >
                      {cityRequestPending ? "جارٍ الإرسال…" : "إرسال"}
                    </button>
                    <button
                      type="button"
                      disabled={cityRequestPending}
                      onClick={() => { setShowCityRequest(false); setCityRequestInput(""); setCityRequestError(""); }}
                      className="h-9 w-9 rounded-xl border border-border flex items-center justify-center hover:bg-muted transition-colors shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {cityRequestError && <p role="alert" className="mt-2 text-sm font-medium text-red-600 dark:text-red-400">{cityRequestError}</p>}
              </div>
            </motion.div>

            </>}

            {step === 3 && <>
            {/* ── Section 3: Custom Features (Other) ──────────────── */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
              className="bg-card border border-border rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <Star className="w-5 h-5 text-primary" />
                مميزات إضافية (اختياري)
              </h2>

              <label className="flex items-center gap-3 cursor-pointer">
                <Checkbox
                  checked={showCustomFeature}
                  onCheckedChange={(v) => setShowCustomFeature(!!v)}
                />
                <span className="text-sm font-medium text-foreground">لدي مميزات خاصة أريد ذكرها</span>
              </label>

              {showCustomFeature && (
                <div className="space-y-3 rounded-xl border border-dashed border-primary/40 bg-primary/4 p-4">
                  <p className="text-xs text-muted-foreground">أضف مميزاتك الخاصة — اكتب ثم اضغط <strong>Enter</strong> أو <strong>+</strong></p>

                  {customFeatureTags.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {customFeatureTags.map((tag, i) => (
                        <span key={i} className="inline-flex items-center gap-1.5 bg-primary/10 text-primary border border-primary/20 rounded-full px-3 py-1 text-sm font-medium">
                          ✨ {tag}
                          <button
                            type="button"
                            onClick={() => removeCustomFeature(i)}
                            className="text-primary/60 hover:text-destructive transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <Input
                      type="text"
                      placeholder="مثال: توصيل مجاني، تركيب بدقيقتين..."
                      value={customFeatureInput}
                      onChange={(e) => setCustomFeatureInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomFeature(); } }}
                      className="h-10 text-sm flex-1"
                    />
                    <button
                      type="button"
                      onClick={addCustomFeature}
                      disabled={!customFeatureInput.trim()}
                      className="h-10 w-10 rounded-xl border border-primary bg-primary text-primary-foreground font-bold text-lg flex items-center justify-center hover:bg-primary/90 disabled:opacity-40 transition-colors shrink-0"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}
            </motion.div>

            {/* ── Section 4: Logo ──────────────────────────────────── */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}
              className="bg-card border border-border rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-primary" />
                الشعار الرئيسي <span className="text-xs text-[#734f36] font-semibold">(اختياري)</span>
              </h2>

              <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogoSelect} className="hidden" />

              {logo ? (
                <div className="relative w-28 h-28 rounded-2xl overflow-hidden border-2 border-primary/30 group">
                  <img src={logo.preview} alt="شعار" className="w-full h-full object-cover" />
                  {logo.url === "" && (
                    <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                      <Loader2 className="w-6 h-6 text-white animate-spin" />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={async () => { if (await confirmMediaRemoval()) setLogo(null); }}
                    className="absolute top-1 left-1 w-6 h-6 bg-black/60 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={isUploadingLogo}
                  className="flex items-center gap-3 px-5 py-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 hover:bg-primary/5 transition-all text-sm text-muted-foreground"
                >
                  {isUploadingLogo ? <Loader2 className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
                  {isUploadingLogo ? "جارٍ الضغط والرفع..." : "اختر الشعار"}
                </button>
              )}
            </motion.div>

            {/* ── Section 5: Gallery + Video ───────────────────────── */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.14 }}
              className="bg-card border border-border rounded-2xl p-6 space-y-5">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-primary" />
                الصور والفيديو
              </h2>

              {/* Media limits info */}
              <div className="bg-muted/50 rounded-xl p-3.5 space-y-1 text-xs text-[#555555]">
                <p>📸 <strong className="text-[#734f36]">الصور:</strong> بحد أقصى {MAX_GALLERY} صور (حتى 2MB للصورة) — تُحوَّل تلقائياً إلى WebP</p>
                <p>🎬 <strong className="text-[#734f36]">الفيديو:</strong> مقطع واحد (حتى 15MB، 30 ثانية) — يُضغَط إلى MP4 تلقائياً</p>
              </div>

              {/* Gallery */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-semibold text-foreground">
                    معرض الصور <span className="text-red-500">*</span>
                    <span className="text-xs text-muted-foreground font-normal ms-2">(3 صور على الأقل)</span>
                  </p>
                  <span className="text-xs text-muted-foreground">{gallery.length} / {MAX_GALLERY}</span>
                </div>
                {fieldErrors.galleryPhotos && (
                  <p className="text-sm text-red-600 dark:text-red-400 mb-2 flex items-center gap-1.5">
                    <X className="w-4 h-4 shrink-0" />{fieldErrors.galleryPhotos}
                  </p>
                )}

                <input ref={galleryInputRef} type="file" accept="image/*" multiple onChange={handleGalleryInput} className="hidden" />

                {gallery.length > 0 && (
                  <div className="grid grid-cols-4 gap-2 mb-3">
                    {gallery.map((photo, idx) => (
                      <div key={photo.preview} className="relative rounded-xl overflow-hidden aspect-square border border-border group">
                        <img src={photo.preview} alt={photo.name} className="w-full h-full object-cover" />
                        {photo.url === "" && (
                          <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                            <Loader2 className="w-5 h-5 text-white animate-spin" />
                          </div>
                        )}
                        {photo.url === "error" && (
                          <div className="absolute inset-0 bg-red-500/60 flex items-center justify-center">
                            <X className="w-5 h-5 text-white" />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => removeGalleryPhoto(idx)}
                          className="absolute top-1 left-1 w-6 h-6 bg-black/60 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {gallery.length < MAX_GALLERY && (
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    disabled={isUploadingGallery}
                    className="w-full flex flex-col items-center gap-2 py-5 rounded-xl border-2 border-dashed border-border hover:border-primary/50 hover:bg-primary/5 transition-all text-muted-foreground"
                  >
                    {isUploadingGallery ? (
                      <Loader2 className="w-6 h-6 animate-spin" />
                    ) : (
                      <Upload className="w-6 h-6" />
                    )}
                    <span className="text-sm font-medium">
                      {isUploadingGallery ? "جارٍ الضغط والرفع..." : `أضف صوراً (${MAX_GALLERY - gallery.length} متبقية)`}
                    </span>
                  </button>
                )}
              </div>

              {/* Video */}
              <div>
                <p className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                  <Video className="w-4 h-4 text-primary" />
                  فيديو تعريفي <span className="text-xs text-[#734f36] font-semibold">(اختياري)</span>
                </p>
                <input ref={videoInputRef} type="file" accept="video/*" onChange={handleVideoInput} className="hidden" />

                {video ? (
                  <div className="relative rounded-xl overflow-hidden border border-border group">
                    <video src={video.preview} className="w-full max-h-52 object-cover" muted />
                    {video.url === "" && (
                      <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2">
                        <Loader2 className="w-8 h-8 text-white animate-spin" />
                        <span className="text-white text-sm">جارٍ ضغط الفيديو ورفعه...</span>
                      </div>
                    )}
                    {video.url !== "" && (
                      <div className="absolute top-2 right-2">
                        <span className="bg-green-600 text-white text-xs font-semibold px-2.5 py-1 rounded-full">✓ تم الرفع</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={async () => { if (await confirmMediaRemoval()) setVideo(null); }}
                      className="absolute top-2 left-2 w-7 h-7 bg-black/60 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={isUploadingVideo}
                    className="w-full flex flex-col items-center gap-2 py-5 rounded-xl border-2 border-dashed border-border hover:border-primary/50 hover:bg-primary/5 transition-all text-muted-foreground"
                  >
                    {isUploadingVideo ? <Loader2 className="w-6 h-6 animate-spin" /> : <Video className="w-6 h-6" />}
                    <span className="text-sm font-medium">
                      {isUploadingVideo ? "جارٍ الضغط والرفع..." : "ارفع مقطع فيديو (حتى 30 ثانية)"}
                    </span>
                  </button>
                )}
                <p className="mt-2 text-xs text-muted-foreground">يرجى رفع فيديو بدون خلفية موسيقية</p>
              </div>

              {(fieldErrors.logoUrl || fieldErrors.videoUrl) && (
                <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <X className="w-4 h-4 shrink-0" />
                  {fieldErrors.logoUrl ?? fieldErrors.videoUrl}
                </p>
              )}
              {uploadError && (
                <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <X className="w-4 h-4 shrink-0" />
                  {uploadError}
                </p>
              )}
            </motion.div>

            </>}

            {step === 4 && <>
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
              className="bg-card border border-border rounded-2xl p-6 space-y-3" data-testid="card-service-review">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2">
                <CheckCircle className="w-5 h-5 text-primary" />
                مراجعة البيانات
              </h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                {[
                  ["اسم النشاط", form.businessName.trim()],
                  ["الفئة", form.category === "other" ? customCategory.trim() : arabicServiceCategoryLabel(orderedServiceCategories.find((c) => c.key === form.category)?.labelAr ?? form.category)],
                  ...(subcategory ? [["التخصص", subcategory.labelAr]] : []),
                  ["المنطقة", selectedRegion?.name ?? ""],
                  ["المدينة", selectedPrimaryCity],
                  ["رقم واتساب", toAr(form.whatsappNumber)],
                  ["وحدة التسعير", pricingUnitOptions.find((o) => o.value === form.pricingUnit)?.label ?? ""],
                  ["نطاق الخدمة", coverageAll ? ALL_KINGDOM_COVERAGE : `${toAr(resolveLocation().resolvedCoverageTags.length)} مدينة`],
                  ["الوسائط", `${toAr(gallery.filter((p) => p.url && p.url !== "error").length)} صور${video ? " وفيديو" : ""}${logo ? " وشعار" : ""}`],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 border-b border-border/60 py-1.5">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-semibold text-foreground text-left truncate">{v || "—"}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">يمكنك الرجوع لأي خطوة لتعديل البيانات دون فقدان ما أدخلته.</p>
            </motion.div>

            {/* ── Section 6: Legal Declaration ─────────────────────── */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.16 }}
              className="bg-card border border-border rounded-2xl p-6">
              <h2 className="text-lg font-bold text-[#734f36] pb-3 border-b border-border flex items-center gap-2 mb-4">
                <ShieldCheck className="w-5 h-5 text-primary" />
                الإقرار القانوني <span className="text-[#734f36] text-sm font-semibold">(إلزامي)</span>
              </h2>

              <label className="flex items-start gap-3 cursor-pointer group">
                <Checkbox
                  checked={legalAccepted}
                  onCheckedChange={(v) => setLegalAccepted(!!v)}
                  className="mt-0.5 shrink-0"
                />
                <span className="text-sm font-semibold text-[#4b3323] leading-relaxed group-hover:text-[#362318] transition-colors">
                  أقر بأنني المالك أو المفوض الرسمي لهذه الخدمة، وأتحمل المسؤولية القانونية الكاملة عن صحة البيانات المذكورة، وأوافق على شروط وسياسات منصة تكيّة.
                </span>
              </label>
              {fieldErrors.legalAccepted && (
                <p className="mt-2 text-xs text-red-600 dark:text-red-400">{fieldErrors.legalAccepted}</p>
              )}
            </motion.div>
            </>}

            {/* ── Submit ───────────────────────────────────────────── */}
            {submitError && (
              <motion.div
                role="alert"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 rounded-xl px-4 py-3 text-red-700 dark:text-red-400 text-sm flex items-center gap-2"
              >
                <X className="w-4 h-4 shrink-0" />
                {submitError}
              </motion.div>
            )}
            {showQuotaAction && !editSubmissionId && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (planLimits?.active === false && !planLimits.canSubmitActivities) navigate("/subscription");
                  else setShowAddonPayment(true);
                }}
              >
                {planLimits?.active === false && !planLimits.canSubmitActivities
                  ? "تجديد الاشتراك"
                  : "إضافة عقار أو خدمة"}
              </Button>
            )}

            <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
              {step > 1 ? (
                <Button type="button" variant="outline" onClick={goBack} disabled={isSubmitting} className="h-11 px-5 gap-2" data-testid="button-wizard-back">
                  <ArrowRight className="w-4 h-4" /> السابق
                </Button>
              ) : <div className="hidden sm:block" />}
              {step < SERVICE_WIZARD_TOTAL ? (
                <Button type="button" onClick={goNext} className="h-11 px-8 gap-2" data-testid="button-wizard-next">
                  التالي <ArrowLeft className="w-4 h-4" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="lg"
                  className="min-w-0 flex-1 whitespace-normal text-base font-bold py-6 rounded-2xl"
                  disabled={!canSubmit || (!editSubmissionId && isAuthenticated && planLimitsLoading)}
                  data-testid="button-submit-service"
                >
                  {isSubmitting ? (
                    <><Loader2 className="w-5 h-5 me-2 animate-spin" />جارٍ الإرسال...</>
                  ) : (isUploadingLogo || isUploadingGallery || isUploadingVideo || gallery.some((p) => p.url === "")) ? (
                    <><Loader2 className="w-5 h-5 me-2 animate-spin" />انتظر اكتمال رفع الملفات...</>
                  ) : (
                    <><CheckCircle className="w-5 h-5 me-2" />إرسال الطلب للمراجعة</>
                  )}
                </Button>
              )}
            </div>
          </form>
        </div>
      </main>
      <AddonPaymentModal
        open={showAddonPayment}
        onClose={() => setShowAddonPayment(false)}
        addonType="service"
        selectableType
      />
    </div>
  );
}
