import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSavedGuide, saveSectionGuide, uploadedGuideTitle } from "./sectionGuideSave";
import { sectionGuidesFor } from "./sectionGuideCatalog";

const draft = { sectionKey: "notifications", title: "الإشعارات", videoUrl: "/api/storage/objects/uploads/example.mp4" };

test("uploaded video without a title gets the Arabic filename as its publishable title", () => {
  assert.equal(uploadedGuideTitle("الاشعارات.mp4"), "الاشعارات");
  assert.equal(uploadedGuideTitle("شرح_الإشعارات.MP4", "  عنوان مخصص  "), "عنوان مخصص");
  assert.equal(uploadedGuideTitle("شرح_الإشعارات.MP4", " "), "شرح الإشعارات");
  assert.equal(uploadedGuideTitle(".mp4"), "شرح القسم");
});

test("notifications are published only after the server confirms their actual record", async () => {
  let calls = 0;
  const saved = await saveSectionGuide(async (path, request) => {
    calls++;
    assert.equal(path, "/admin/section-guides");
    assert.equal(request?.method, "POST");
    assert.deepEqual(JSON.parse(request?.body as string), draft);
    return Response.json({ id: 42, ...draft });
  }, { ...draft, title: ` ${draft.title} ` });
  assert.equal(calls, 1);
  assert.equal(saved.id, 42);
  assert.equal(saved.sectionKey, "notifications");
});

test("a missing title produces a clear error instead of silently ignoring save", async () => {
  let calls = 0;
  await assert.rejects(saveSectionGuide(async () => {
    calls++;
    return Response.json({});
  }, { ...draft, title: " " }), /عنوان الشرح/);
  assert.equal(calls, 0);
});

test("an upload is not reported published when record creation fails, and its URL remains retryable", async () => {
  const original = { ...draft };
  await assert.rejects(saveSectionGuide(async () => Response.json(
    { error: "قاعدة البيانات غير متاحة" }, { status: 503 },
  ), original), /قاعدة البيانات غير متاحة/);
  assert.deepEqual(original, draft);
  const saved = await saveSectionGuide(async () => Response.json({ id: 43, ...original }), original);
  assert.equal(saved.videoUrl, draft.videoUrl);
});

test("malformed or mismatched success responses never falsely confirm publication", async () => {
  for (const response of [{}, { id: 1, ...draft, sectionKey: "service_notifications" }]) {
    await assert.rejects(saveSectionGuide(async () => Response.json(response), draft), /لم يؤكد الخادم/);
  }
});

test("saved notifications become immediately available to owners without mixing activities", () => {
  const serviceGuide = { id: 5, section_key: "service_notifications", title: "خدمات", video_url: "/service.mp4" };
  const saved = { id: 42, ...draft };
  const merged = mergeSavedGuide([serviceGuide], saved);
  assert.deepEqual(sectionGuidesFor(merged, "notifications").map(row => row.video_url), [draft.videoUrl]);
  assert.deepEqual(sectionGuidesFor(merged, "service_notifications"), [serviceGuide]);
  assert.equal(mergeSavedGuide(merged, saved).length, 2);
  assert.equal(mergeSavedGuide(undefined, saved).length, 1);
});

test("admin upload awaits publication and retains the draft URL on save errors", () => {
  const source = readFileSync(new URL("../pages/admin/CentralSettingsTab.tsx", import.meta.url), "utf8");
  assert.ok(source.includes("await addGuide(key, uploadedEntry)"));
  assert.ok(source.includes("await saveSectionGuide(apiFetch"));
  assert.ok(source.includes("previous => mergeSavedGuide(previous, saved)"));
  assert.ok(source.includes("رُفع الملف ولم يُنشر الشرح بعد"));
  assert.ok(source.includes("رابط الملف محفوظ في النموذج"));
  assert.ok(!source.includes("تم الرفع، اضغط للتغيير"));
});

test("guide actions sit in a dedicated bar below full-width scrollable tabs without crowding mobile", () => {
  const toolbar = readFileSync(new URL("../components/owner/SectionGuideToolbar.tsx", import.meta.url), "utf8");
  const navigation = readFileSync(new URL("../components/owner/OwnerSubnav.tsx", import.meta.url), "utf8");
  const dashboard = readFileSync(new URL("../pages/Dashboard.tsx", import.meta.url), "utf8");
  const service = readFileSync(new URL("../components/owner/ServiceManagementNavigation.tsx", import.meta.url), "utf8");
  assert.ok(navigation.includes("data-guide-navigation"));
  assert.ok(navigation.includes("flex-col"));
  assert.ok(navigation.includes("{actions}"));
  assert.ok(!toolbar.includes("mb-4"));
  assert.ok(!toolbar.includes("flex w-full"));
  assert.ok(!toolbar.includes("<summary"));
  assert.ok(!toolbar.includes("<details"));
  assert.equal((toolbar.match(/<SectionGuideButton /g) ?? []).length, 1);
  assert.equal((dashboard.match(/actions={<SectionGuideToolbar/g) ?? []).length, 2);
  assert.ok(service.includes("actions={<SectionGuideToolbar"));
  const chaletsIndex = dashboard.indexOf('{ id: "chalets"');
  const calendarIndex = dashboard.indexOf('{ id: "calendar"');
  const seasonsIndex = dashboard.indexOf('{ id: "seasons"');
  assert.ok(chaletsIndex > 0 && calendarIndex > chaletsIndex && calendarIndex < seasonsIndex, "calendar tab must appear immediately after chalets");
});
