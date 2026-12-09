import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyAdminVideoUrl, resolveAdminMediaUrl, resolveInstagramUrl } from "./adminMediaUtils";

test("resolveAdminMediaUrl preserves relative uploaded storage paths with base prefix", () => {
  assert.equal(resolveAdminMediaUrl("/api/storage/objects/abc.mp4", ""), "/api/storage/objects/abc.mp4");
  assert.equal(resolveAdminMediaUrl("/api/storage/objects/abc.mp4", "/app"), "/app/api/storage/objects/abc.mp4");
  assert.equal(resolveAdminMediaUrl("/app/api/storage/objects/abc.mp4", "/app"), "/app/api/storage/objects/abc.mp4");
  assert.equal(resolveAdminMediaUrl("javascript:alert(1)", ""), null);
});

test("classifyAdminVideoUrl classifies uploaded storage videos as direct HTML5 video", () => {
  const info = classifyAdminVideoUrl("/api/storage/objects/uploads/clip-123", "");
  assert.deepEqual(info, {
    kind: "direct",
    src: "/api/storage/objects/uploads/clip-123",
    openUrl: "/api/storage/objects/uploads/clip-123",
  });
});

test("classifyAdminVideoUrl classifies YouTube links as embeddable youtube video", () => {
  const watch = classifyAdminVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(watch?.kind, "youtube");
  assert.equal(watch?.src, "https://www.youtube.com/embed/dQw4w9WgXcQ");

  const short = classifyAdminVideoUrl("https://youtu.be/dQw4w9WgXcQ");
  assert.equal(short?.kind, "youtube");
  assert.equal(short?.src, "https://www.youtube.com/embed/dQw4w9WgXcQ");
});

test("classifyAdminVideoUrl classifies Instagram/TikTok links as external links", () => {
  const ext = classifyAdminVideoUrl("https://www.instagram.com/reel/abc123/");
  assert.equal(ext?.kind, "external");
  assert.equal(ext?.openUrl, "https://www.instagram.com/reel/abc123/");
});

test("resolveInstagramUrl turns bare handle into clickable instagram URL", () => {
  assert.equal(resolveInstagramUrl("@takyeh_sa"), "https://instagram.com/takyeh_sa");
  assert.equal(resolveInstagramUrl("https://instagram.com/takyeh_sa"), "https://instagram.com/takyeh_sa");
  assert.equal(resolveInstagramUrl("  "), null);
});
