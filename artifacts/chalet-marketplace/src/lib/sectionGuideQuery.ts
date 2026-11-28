export type GuideVideo = { id: number; section_key: string; title: string; video_url: string };

/** Both API projections refer to the same persisted keys; never mix activity keys. */
export function normalizeGuideVideos(value: unknown): GuideVideo[] {
  if (!Array.isArray(value)) throw new Error("استجابة شروحات القسم غير صالحة");
  return value.map(row => {
    const id = Number(row?.id);
    const section_key = row?.section_key ?? row?.sectionKey;
    const video_url = row?.video_url ?? row?.videoUrl;
    if (!Number.isInteger(id) || id <= 0 || typeof section_key !== "string" || !section_key.trim()
      || typeof row?.title !== "string" || typeof video_url !== "string" || !video_url.trim()) {
      throw new Error("بيانات سجل شرح القسم غير مكتملة");
    }
    return { id, section_key: section_key.trim(), title: row.title.trim() || "شرح القسم", video_url: video_url.trim() };
  });
}

/** Shared by every player so re-uploaded lessons refresh in open dashboards. */
export function sectionGuideQueryOptions(fetcher: (path: string, options?: RequestInit) => Promise<Response>) {
  return {
    queryKey: ["section-guides"] as const,
    queryFn: async (): Promise<GuideVideo[]> => {
      const response = await fetcher("/owner/section-guides", { cache: "no-store" });
      if (!response.ok) throw new Error("تعذر تحديث شروحات القسم");
      return normalizeGuideVideos(await response.json());
    },
    staleTime: 0,
    refetchOnMount: "always" as const,
    refetchOnWindowFocus: "always" as const,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  };
}
