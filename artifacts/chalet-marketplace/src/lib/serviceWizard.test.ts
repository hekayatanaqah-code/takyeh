import assert from "node:assert/strict";
import { it } from "node:test";
import {
  firstErrorStep, stepForField, validateServiceStep, validateServiceWizard,
  type ServiceWizardSnapshot,
} from "./serviceWizard";

const valid: ServiceWizardSnapshot = {
  businessName: "نطيطات الفرح", category: "other", customCategory: "حلويات",
  whatsappNumber: "0512345678", yearsOfExperience: "5", pricingUnit: "per_day",
  dailyCapacity: "2", requiresInsurance: false, insuranceAmount: "",
  region: "1", resolvedCity: "بريدة", cityIsCustom: false, resolvedCoverageTags: ["بريدة"],
  galleryUrls: ["a", "b", "c"], galleryUploading: false, logoPending: false, videoPending: false,
  legalAccepted: true,
};

it("accepts a complete snapshot", () => {
  assert.deepEqual(validateServiceWizard(valid), {});
});

it("validates only the current step's fields", () => {
  const s = { ...valid, businessName: "", region: "", legalAccepted: false };
  assert.deepEqual(Object.keys(validateServiceStep(1, s)), ["businessName"]);
  assert.deepEqual(Object.keys(validateServiceStep(2, s)), ["region"]);
  assert.deepEqual(Object.keys(validateServiceStep(4, s)), ["legalAccepted"]);
});

it("requires an Arabic custom category on step 1", () => {
  assert.ok(validateServiceStep(1, { ...valid, customCategory: "" }).customCategory);
  assert.ok(validateServiceStep(1, { ...valid, customCategory: "sweets" }).customCategory);
});

it("blocks the media step while uploads are pending", () => {
  assert.ok(validateServiceStep(3, { ...valid, galleryUrls: ["a", "b", "c", ""] }).galleryPhotos);
  assert.ok(validateServiceStep(3, { ...valid, logoPending: true }).logoUrl);
  assert.ok(validateServiceStep(3, { ...valid, videoPending: true }).videoUrl);
  assert.ok(validateServiceStep(3, { ...valid, galleryUrls: ["a", "error", "c"] }).galleryPhotos);
});

it("routes server field errors to the earliest owning step", () => {
  assert.equal(firstErrorStep({ galleryPhotos: "x", whatsappNumber: "y" }), 1);
  assert.equal(firstErrorStep({ serviceCityId: "x" }), 2);
  assert.equal(firstErrorStep({ somethingUnknown: "x" }), 4);
  assert.equal(firstErrorStep({}), null);
  assert.equal(stepForField("customCategory"), 1);
});

it("keeps the draft, coverage, and uploaded URLs unchanged during validation", () => {
  const draft = structuredClone(valid);
  const before = structuredClone(draft);
  for (const step of [1, 2, 3, 2, 1, 2, 3, 4]) {
    validateServiceStep(step, draft);
  }
  assert.deepEqual(draft, before);
});

it("supports Arabic phone digits without relaxing the required local format", () => {
  assert.deepEqual(validateServiceStep(1, { ...valid, whatsappNumber: "٠٥١٢٣٤٥٦٧٨" }), {});
  assert.ok(validateServiceStep(1, { ...valid, whatsappNumber: "٥١٢٣٤٥٦٧٨" }).whatsappNumber);
  assert.ok(validateServiceStep(1, { ...valid, whatsappNumber: "٠٥١٢٣٤٥٦٧٨٩" }).whatsappNumber);
});

it("location and coverage must be complete before leaving their step", () => {
  const errors = validateServiceStep(2, {
    ...valid, region: "", resolvedCity: "", cityIsCustom: true, resolvedCoverageTags: [],
  });
  assert.deepEqual(Object.keys(errors), ["region", "city", "coverageTags"]);
  assert.equal(firstErrorStep(errors), 2);
});

it("checks insurance only when enabled and retains zero years of experience", () => {
  assert.deepEqual(validateServiceStep(1, { ...valid, yearsOfExperience: "0" }), {});
  assert.ok(validateServiceStep(1, { ...valid, requiresInsurance: true, insuranceAmount: "0" }).insuranceAmount);
  assert.deepEqual(validateServiceStep(1, { ...valid, requiresInsurance: true, insuranceAmount: "500" }), {});
});

it("full submission rechecks earlier steps and requires final legal consent", () => {
  const errors = validateServiceWizard({ ...valid, businessName: "", legalAccepted: false });
  assert.ok(errors.businessName);
  assert.ok(errors.legalAccepted);
  assert.equal(firstErrorStep(errors), 1);
  assert.deepEqual(validateServiceStep(4, { ...valid, legalAccepted: false }), {
    legalAccepted: "يجب الموافقة على الإقرار القانوني",
  });
});
