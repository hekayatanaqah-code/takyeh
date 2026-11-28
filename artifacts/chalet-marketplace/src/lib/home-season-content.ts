export const HOME_SEASON_DEFAULTS = {
  home_seasons_badge: "المواسم والأعياد",
  home_seasons_title: "احجز أيامك في المواسم والأعياد مبكراً",
  home_seasons_description: "اختر الموسم، ثم حدّد أيامك من داخله لتظهر لك الأماكن والخدمات المتاحة بأسعار ملاكها.",
} as const;

export const HOME_SEASON_CONTENT_FIELDS = [
  { key: "home_seasons_badge", label: "الشارة / العنوان الفرعي", maxLength: 120 },
  { key: "home_seasons_title", label: "العنوان الرئيسي", maxLength: 250 },
  { key: "home_seasons_description", label: "النص الوصفي", maxLength: 500 },
] as const;

export function resolveHomeSeasonContent(settings: Record<string, unknown> = {}) {
  const text = (key: keyof typeof HOME_SEASON_DEFAULTS) => {
    const value = settings[key];
    return typeof value === "string" && value.trim() ? value.trim() : HOME_SEASON_DEFAULTS[key];
  };
  return {
    badge: text("home_seasons_badge"),
    title: text("home_seasons_title"),
    description: text("home_seasons_description"),
  };
}
