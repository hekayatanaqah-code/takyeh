import type { GuideVideo } from "./sectionGuideQuery";

export type SavedSectionGuide = { id: number; sectionKey: string; title: string; videoUrl: string };
export type SectionGuideDraft = { sectionKey: string; title: string; videoUrl: string };

export function uploadedGuideTitle(fileName: string, title = "") {
  return title.trim() || fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "شرح القسم";
}

/** Uploading bytes alone is not publishing: require a confirmed database record. */
export async function saveSectionGuide(
  fetcher: (path: string, options?: RequestInit) => Promise<Response>,
  draft: SectionGuideDraft,
): Promise<SavedSectionGuide> {
  const body = {
    sectionKey: draft.sectionKey.trim(), title: draft.title.trim(), videoUrl: draft.videoUrl.trim(),
  };
  if (!body.title) throw new Error("يرجى كتابة عنوان الشرح قبل الحفظ");
  if (!body.sectionKey || !body.videoUrl) throw new Error("يرجى إضافة فيديو الشرح قبل الحفظ");
  const response = await fetcher("/admin/section-guides", { method: "POST", body: JSON.stringify(body) });
  const row = await response.json().catch(() => null);
  if (!response.ok) throw new Error(row?.error || `تعذر حفظ الشرح (HTTP ${response.status})`);
  if (!Number.isInteger(row?.id) || row.sectionKey !== body.sectionKey || !row.videoUrl || !row.title) {
    throw new Error("لم يؤكد الخادم حفظ سجل الشرح؛ أعد محاولة الحفظ دون إعادة رفع الملف");
  }
  return row;
}

export function mergeSavedGuide(guides: GuideVideo[] | undefined, saved: SavedSectionGuide): GuideVideo[] {
  return [...(guides ?? []).filter(guide => guide.id !== saved.id), {
    id: saved.id, section_key: saved.sectionKey, title: saved.title, video_url: saved.videoUrl,
  }];
}
