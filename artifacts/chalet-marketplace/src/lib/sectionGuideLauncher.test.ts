import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SectionGuideLauncher } from "../components/owner/SectionGuideLauncher";
import { guidePlayerSections } from "./sectionGuideCatalog";
import { normalizeGuideVideos, sectionGuideQueryOptions } from "./sectionGuideQuery";

const videos = normalizeGuideVideos([
  { id: 1, sectionKey: "notifications", title: "الإشعارات", videoUrl: "/notification.mp4" },
  { id: 2, section_key: "service_notifications", title: "إشعارات الخدمات", video_url: "/service.mp4" },
  { id: 3, section_key: "adminFinance", title: "المالية", video_url: "/finance.mp4" },
]);

test("every layout has exactly one native launcher, without nested buttons or a dropdown frame", () => {
  for (const scope of ["property", "service", "both"] as const) {
    for (const overview of [undefined, "adminFinance"]) {
      const html = renderToStaticMarkup(React.createElement(SectionGuideLauncher, {
        sections: guidePlayerSections("notifications", scope, overview), videos,
      }));
      assert.equal((html.match(/<button\b/g) ?? []).length, 1, `${scope} ${overview}`);
      assert.ok(html.includes("شروحات القسم"));
      assert.ok(!html.includes("<summary"));
      assert.ok(!html.includes("<details"));
      assert.equal((html.match(/data-guide-section=/g) ?? []).length, 1);
    }
  }
});

test("notification records in either API field format resolve to the exact independent activity key", async () => {
  for (const row of [
    { id: 8, sectionKey: "notifications", title: "الإشعارات", videoUrl: "/new.mp4" },
    { id: 8, section_key: "notifications", title: "الإشعارات", video_url: "/new.mp4" },
  ]) {
    const records = await sectionGuideQueryOptions(async () => Response.json([row])).queryFn();
    const property = renderToStaticMarkup(React.createElement(SectionGuideLauncher, {
      sections: guidePlayerSections("notifications", "property"), videos: records,
    }));
    assert.ok(property.includes('data-guide-section="notifications"'));
    const service = renderToStaticMarkup(React.createElement(SectionGuideLauncher, {
      sections: guidePlayerSections("notifications", "service"), videos: records,
    }));
    assert.equal(service, "");
  }
});

test("loading and server errors are not silently presented as no saved tutorials", () => {
  for (const state of [{ loading: true }, { error: true }]) {
    const html = renderToStaticMarkup(React.createElement(SectionGuideLauncher, {
      sections: guidePlayerSections("notifications", "property"), videos: [], ...state,
    }));
    assert.equal((html.match(/<button\b/g) ?? []).length, 1);
  }
  assert.throws(() => normalizeGuideVideos({ rows: videos }), /غير صالحة/);
  assert.throws(() => normalizeGuideVideos([{ id: 1 }]), /غير مكتملة/);
});
