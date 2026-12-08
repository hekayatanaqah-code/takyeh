import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveOwnerPreviewLink } from "./ownerPreviewLink";

test("property owners open /chalets/:id", () => {
  assert.deepEqual(
    resolveOwnerPreviewLink({ primaryPropertyId: 3, primaryServiceId: null }, ""),
    {
      href: "/chalets/3",
      label: "معاينة العقار",
      title: "معاينة العقار كما يراه العملاء",
    },
  );
});

test("service owners with a published provider open /providers/:id (never /services/:id)", () => {
  assert.deepEqual(
    resolveOwnerPreviewLink({ primaryPropertyId: null, primaryServiceId: 13, primaryServiceSubmissionId: 9 }, "/app"),
    {
      href: "/app/providers/13",
      label: "عرض التفاصيل",
      title: "عرض تفاصيل الخدمة",
    },
  );
});

test("service owners with only a pending submission open /providers/:submissionId?source=submission", () => {
  assert.deepEqual(
    resolveOwnerPreviewLink({ primaryPropertyId: null, primaryServiceId: null, primaryServiceSubmissionId: 27 }, ""),
    {
      href: "/providers/27?source=submission",
      label: "عرض التفاصيل",
      title: "معاينة طلب الخدمة",
    },
  );
});

test("owners with neither property nor service return null", () => {
  assert.equal(resolveOwnerPreviewLink({ primaryPropertyId: null, primaryServiceId: null, primaryServiceSubmissionId: null }), null);
});
