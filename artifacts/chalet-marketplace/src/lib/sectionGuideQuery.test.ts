import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { QueryClient } from "@tanstack/react-query";
import { sectionGuideQueryOptions, type GuideVideo } from "./sectionGuideQuery";
import { FINANCE_TAB_GUIDE_KEYS, PROPERTY_TAB_GUIDE_KEYS, sectionGuideKey, sectionGuidesFor } from "./sectionGuideCatalog";

const video = (id: number, section_key = "notifications"): GuideVideo =>
  ({ id, section_key, title: `شرح ${id}`, video_url: `/video-${id}.mp4` });

test("notifications use their existing keys and all navigation aliases resolve to persisted keys", () => {
  assert.equal(FINANCE_TAB_GUIDE_KEYS.notifications, "notifications");
  assert.equal(sectionGuideKey(FINANCE_TAB_GUIDE_KEYS.notifications, "service"), "service_notifications");
  assert.equal(FINANCE_TAB_GUIDE_KEYS.revenue, "revenues");
  assert.equal(FINANCE_TAB_GUIDE_KEYS.staff, "employees");
  assert.equal(FINANCE_TAB_GUIDE_KEYS.history, "transactions");
  assert.equal(PROPERTY_TAB_GUIDE_KEYS.insurance, "deposits");
  assert.equal(PROPERTY_TAB_GUIDE_KEYS.messages, "messageSettings");
});
test("a newly uploaded notifications guide replaces a cached empty result immediately on remount", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let rows: GuideVideo[] = [], calls = 0;
  const options = sectionGuideQueryOptions(async (path, request) => {
    calls++;
    assert.equal(path, "/owner/section-guides");
    assert.equal(request?.cache, "no-store");
    return Response.json(rows);
  });
  try {
    assert.deepEqual(await client.fetchQuery(options), []);
    rows = [video(8), video(9, "service_notifications")];
    const fresh = await client.fetchQuery(options);
    assert.equal(calls, 2);
    assert.deepEqual(sectionGuidesFor(fresh, "notifications").map(row => row.id), [8]);
    assert.deepEqual(sectionGuidesFor(fresh, "service_notifications").map(row => row.id), [9]);
    assert.equal(options.refetchOnMount, "always");
    assert.equal(options.refetchOnWindowFocus, "always");
    assert.equal(options.refetchInterval, 15_000);
    assert.equal(options.refetchIntervalInBackground, false);
  } finally { client.clear(); }
});
test("a deleted and re-uploaded guide uses the new ID and URL, not the old playing video snapshot", async () => {
  const client = new QueryClient();
  let rows = [video(1)];
  const options = sectionGuideQueryOptions(async () => Response.json(rows));
  try {
    await client.fetchQuery(options);
    rows = [video(2)];
    const fresh = await client.fetchQuery(options);
    assert.equal(fresh.find(row => row.id === 1), undefined);
    assert.equal(fresh[0].video_url, "/video-2.mp4");
    const source = readFileSync(new URL("../components/owner/SectionGuideLauncher.tsx", import.meta.url), "utf8");
    assert.ok(source.includes("sectionVideos.find(video => video.id === activeVideoId)"));
  } finally { client.clear(); }
});
test("a temporary server failure is not cached as an empty successful guide catalog", async () => {
  const client = new QueryClient();
  client.setQueryData(["section-guides"], [video(5)]);
  const options = sectionGuideQueryOptions(async () => new Response(null, { status: 503 }));
  try {
    await assert.rejects(client.fetchQuery({ ...options, retry: false }), /تعذر تحديث/);
    assert.deepEqual(client.getQueryData(["section-guides"]), [video(5)]);
  } finally { client.clear(); }
});
test("all dashboard sections use the shared toolbar and suppress duplicate inline placements", () => {
  const dashboard = readFileSync(new URL("../pages/Dashboard.tsx", import.meta.url), "utf8");
  const toolbar = readFileSync(new URL("../components/owner/SectionGuideToolbar.tsx", import.meta.url), "utf8");
  const button = readFileSync(new URL("../components/owner/SectionGuideButton.tsx", import.meta.url), "utf8");
  const serviceNavigation = readFileSync(new URL("../components/owner/ServiceManagementNavigation.tsx", import.meta.url), "utf8");
  assert.ok(dashboard.includes("<SectionGuidePlacementContext.Provider value={true}>"));
  assert.ok(button.includes("if (managedPlacement) return null"));
  assert.ok(dashboard.includes("sectionKey={FINANCE_TAB_GUIDE_KEYS[adminFinanceTab]}"));
  assert.ok(dashboard.includes("sectionKey={PROPERTY_TAB_GUIDE_KEYS[visiblePropertyTab]}"));
  assert.ok(serviceNavigation.includes("sectionKey={SERVICE_TAB_GUIDE_KEYS[value]}"));
  assert.ok(toolbar.includes('data-testid="section-guide-toolbar"'));
  assert.ok(toolbar.includes("justify-end"));
});
