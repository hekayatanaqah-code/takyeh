import React, { useState } from "react";
import { BookOpen, ChevronRight, Loader2, Play } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toAr } from "@/lib/utils";
import { sectionGuidesFor, type GuideSection } from "@/lib/sectionGuideCatalog";
import type { GuideVideo } from "@/lib/sectionGuideQuery";

function getYouTubeEmbedUrl(url: string): string | null {
  const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([A-Za-z0-9_-]{11})/);
  return match ? `https://www.youtube.com/embed/${match[1]}?rel=0&modestbranding=1` : null;
}

/** Exactly one native launcher. Activity/overview choices belong inside its dialog. */
export function SectionGuideLauncher({ sections, videos, label = "شروحات القسم", loading = false, error = false, onRetry }: {
  sections: GuideSection[]; videos: GuideVideo[]; label?: string; loading?: boolean; error?: boolean; onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeVideoId, setActiveVideoId] = useState<number | null>(null);
  const sectionVideos = sections.flatMap(section => sectionGuidesFor(videos, section.key));
  const activeVideo = sectionVideos.find(video => video.id === activeVideoId) ?? null;
  if (!loading && !error && sectionVideos.length === 0) return null;

  return (
    <Dialog open={open} onOpenChange={next => {
      setOpen(next);
      setActiveVideoId(null);
      if (next) onRetry?.();
    }}>
      <DialogTrigger asChild>
        <button type="button" data-guide-section={sections[0]?.key}
          data-guide-sections={sections.map(section => section.key).join(",")}
          disabled={loading && sectionVideos.length === 0}
          className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary/10 px-2.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60">
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3 fill-primary" />}
          {label}
          {sectionVideos.length > 1 && (
            <span className="text-[10px] font-medium text-primary/70">({toAr(sectionVideos.length)})</span>
          )}
        </button>
      </DialogTrigger>
      <DialogContent dir="rtl" className="w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl p-0">
        <DialogHeader className="border-b border-border px-5 py-3 pe-12 text-right">
          <DialogTitle className="flex items-center gap-2 text-sm">
            {activeVideo && <button type="button" onClick={() => setActiveVideoId(null)} aria-label="العودة إلى قائمة الشروحات"
              className="rounded-lg p-1 text-muted-foreground hover:bg-muted"><ChevronRight className="h-4 w-4" /></button>}
            <BookOpen className="h-4 w-4 shrink-0 text-primary" />
            {activeVideo ? activeVideo.title : label}
          </DialogTitle>
          <DialogDescription className="sr-only">اختر فيديو لعرض شرح القسم. شروحات كل نشاط موضّحة في القائمة.</DialogDescription>
        </DialogHeader>
        {error && <div role="alert" className="space-y-2 px-5 py-3 text-sm text-destructive">
          <p>تعذر تحميل شروحات القسم من الخادم. أعد المحاولة للتحقق من الشروحات المحفوظة.</p>
          <button type="button" className="underline" onClick={onRetry}>إعادة المحاولة</button>
        </div>}
        {activeVideo ? <div className="relative w-full" style={{ paddingTop: "56.25%" }}>
          {getYouTubeEmbedUrl(activeVideo.video_url) ? (
            <iframe title={activeVideo.title} src={getYouTubeEmbedUrl(activeVideo.video_url) ?? ""}
              className="absolute inset-0 h-full w-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
          ) : (
            <video src={activeVideo.video_url} className="absolute inset-0 h-full w-full bg-black" controls playsInline />
          )}
        </div> : <div className="max-h-[65dvh] divide-y divide-border overflow-y-auto">
          {sectionVideos.map((video, index) => <button key={video.id} type="button" onClick={() => setActiveVideoId(video.id)}
            className="flex w-full items-center gap-3 px-5 py-4 text-start hover:bg-muted/50">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{toAr(index + 1)}</span>
            <span className="min-w-0 flex-1 text-sm font-medium">
              {sections.length > 1 && <span className="block text-xs text-muted-foreground">{sections.find(section => section.key === video.section_key)?.label}</span>}
              {video.title}
            </span>
            <Play className="h-4 w-4 shrink-0 fill-primary/60 text-primary" />
          </button>)}
        </div>}
      </DialogContent>
    </Dialog>
  );
}
