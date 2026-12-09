import { ExternalLink, Film, Play } from "lucide-react";
import { classifyAdminVideoUrl } from "@/lib/adminMediaUtils";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function AdminVideoPreview({
  videoUrl,
  title = "فيديو المعاينة",
  tone = "dark",
}: {
  videoUrl: string | null | undefined;
  title?: string;
  tone?: "dark" | "theme";
}) {
  const info = classifyAdminVideoUrl(videoUrl, BASE);
  if (!info) return null;

  const boxClass =
    tone === "dark"
      ? "rounded-2xl border border-slate-700 bg-slate-800/70 p-4 space-y-3"
      : "rounded-xl border border-border bg-muted/50 p-3.5 space-y-2.5";
  const headingClass =
    tone === "dark"
      ? "text-xs font-bold text-amber-400 flex items-center gap-1.5"
      : "text-xs font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1.5";
  const linkClass =
    tone === "dark"
      ? "inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200 hover:underline"
      : "inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline";

  return (
    <div className={boxClass}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className={headingClass}>
          <Film className="w-4 h-4 shrink-0" />
          {title}
        </p>
        <a
          href={info.openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          فتح الفيديو في نافذة جديدة
        </a>
      </div>

      {info.kind === "direct" && (
        <div className="overflow-hidden rounded-xl bg-black border border-slate-700/60">
          <video
            src={info.src}
            controls
            playsInline
            preload="metadata"
            className="w-full max-h-80 object-contain bg-black"
          />
        </div>
      )}

      {info.kind === "youtube" && (
        <div className="overflow-hidden rounded-xl bg-black aspect-video border border-slate-700/60">
          <iframe
            src={info.src}
            title={title}
            className="w-full h-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}

      {info.kind === "external" && (
        <a
          href={info.openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 border transition-colors ${
            tone === "dark"
              ? "bg-slate-900/80 border-slate-600 hover:border-amber-500/60 text-slate-200"
              : "bg-background border-border hover:border-amber-500/60 text-foreground"
          }`}
        >
          <span className="flex items-center gap-2 text-sm font-semibold min-w-0">
            <Play className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate" dir="ltr">{info.openUrl}</span>
          </span>
          <ExternalLink className="w-4 h-4 text-amber-400 shrink-0" />
        </a>
      )}
    </div>
  );
}
