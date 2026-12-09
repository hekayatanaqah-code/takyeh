export type VideoPreviewKind = "direct" | "youtube" | "external";

export interface VideoPreviewInfo {
  kind: VideoPreviewKind;
  src: string;
  openUrl: string;
}

const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogg|ogv)(?:[?#].*)?$/i;

/**
 * Resolves an admin media URL (absolute https/http or relative /api/storage/... path)
 * safely against the app base path while rejecting unsafe schemes.
 */
export function resolveAdminMediaUrl(rawUrl: string | null | undefined, base = ""): string | null {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const prefix = base.replace(/\/$/, "");
  if (trimmed.startsWith("/")) {
    if (prefix && (trimmed === prefix || trimmed.startsWith(`${prefix}/`))) {
      return trimmed;
    }
    return `${prefix}${trimmed}`;
  }
  return `${prefix}/${trimmed}`;
}

/**
 * Extracts a YouTube video ID from standard watch, share, embed, or shorts URLs.
 */
export function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const id = parsed.pathname.replace(/^\//, "").split("/")[0];
      return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com") {
      if (parsed.pathname === "/watch") {
        const id = parsed.searchParams.get("v");
        return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
      }
      const match = parsed.pathname.match(/^\/(shorts|embed|live)\/([A-Za-z0-9_-]{6,20})/);
      if (match) return match[2];
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Classifies a submitted video URL into an inline HTML5 player, YouTube embed, or external link.
 */
export function classifyAdminVideoUrl(rawUrl: string | null | undefined, base = ""): VideoPreviewInfo | null {
  const resolved = resolveAdminMediaUrl(rawUrl, base);
  if (!resolved) return null;

  const ytId = extractYouTubeVideoId(resolved);
  if (ytId) {
    return {
      kind: "youtube",
      src: `https://www.youtube.com/embed/${ytId}`,
      openUrl: resolved,
    };
  }

  const isLocalUpload =
    resolved.startsWith("/") ||
    /\/api\/storage\//i.test(resolved) ||
    /\/objects\//i.test(resolved);

  if (isLocalUpload || DIRECT_VIDEO_EXT_RE.test(resolved)) {
    return {
      kind: "direct",
      src: resolved,
      openUrl: resolved,
    };
  }

  return {
    kind: "external",
    src: resolved,
    openUrl: resolved,
  };
}

/**
 * Normalizes an Instagram handle or URL into a clickable https link.
 */
export function resolveInstagramUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const handle = trimmed.replace(/^@+/, "").split(/[/?#]/)[0]?.trim();
  if (!handle) return null;
  return `https://instagram.com/${handle}`;
}
