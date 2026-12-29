import { useQuery } from "@tanstack/react-query";

export type ServiceSubcategory = { id: number; categoryKey: string; labelAr: string };

/** Active subcategories of one main category, in the administrator's order. */
export function useServiceSubcategories(categoryKey?: string | null): ServiceSubcategory[] {
  const { data } = useQuery<ServiceSubcategory[]>({
    queryKey: ["catalog", "service-subcategories"],
    queryFn: async () => {
      const r = await fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/service-subcategories`, { credentials: "include" });
      if (!r.ok) throw new Error("فشل تحميل التصنيفات الفرعية");
      return r.json();
    },
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
  return Array.isArray(data) ? data.filter(item => item.categoryKey === categoryKey) : [];
}
