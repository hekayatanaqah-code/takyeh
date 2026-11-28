export type GuideVideo = { id: number; section_key: string; title: string; video_url: string };

/** Shared by every player so re-uploaded lessons refresh in open dashboards. */
export function sectionGuideQueryOptions(fetcher: (path: string, options?: RequestInit) => Promise<Response>) {
  return {
    queryKey: ["section-guides"] as const,
    queryFn: async (): Promise<GuideVideo[]> => {
      const response = await fetcher("/owner/section-guides", { cache: "no-store" });
      if (!response.ok) throw new Error("تعذر تحديث شروحات القسم");
      return response.json();
    },
    staleTime: 0,
    refetchOnMount: "always" as const,
    refetchOnWindowFocus: "always" as const,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  };
}
