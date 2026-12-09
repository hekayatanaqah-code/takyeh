import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCancellationPolicyValue,
  detectCancellationPreset,
  formatCancellationPolicySummary,
  NON_CANCELLABLE_POLICY_TEXT,
} from "./cancellationPolicy";

test("disabled cancellation policy always saves the explicit non-cancellable Arabic statement", () => {
  const result = buildCancellationPolicyValue(false, "free_24h", "نص مخصص");
  assert.deepEqual(result, {
    cancellationWindowEnabled: false,
    cancellationWindowHours: null,
    bookingPolicyText: NON_CANCELLABLE_POLICY_TEXT,
  });
});

test("enabled presets populate Arabic policy text and matching hours", () => {
  assert.deepEqual(buildCancellationPolicyValue(true, "free_24h"), {
    cancellationWindowEnabled: true,
    cancellationWindowHours: 24,
    bookingPolicyText: "إلغاء مجاني قبل الموعد بـ ٢٤ ساعة",
  });
  assert.deepEqual(buildCancellationPolicyValue(true, "free_48h"), {
    cancellationWindowEnabled: true,
    cancellationWindowHours: 48,
    bookingPolicyText: "إلغاء مجاني قبل الموعد بـ ٤٨ ساعة",
  });
  assert.deepEqual(buildCancellationPolicyValue(true, "free_7d"), {
    cancellationWindowEnabled: true,
    cancellationWindowHours: 168,
    bookingPolicyText: "إلغاء مجاني قبل الموعد بـ ٧ أيام",
  });
  assert.deepEqual(buildCancellationPolicyValue(true, "partial_refund"), {
    cancellationWindowEnabled: true,
    cancellationWindowHours: null,
    bookingPolicyText: "استرداد جزئي وفقاً لوقت الإلغاء قبل الموعد",
  });
});

test("custom cancellation policy preserves owner custom text and detects custom preset", () => {
  const custom = buildCancellationPolicyValue(true, "custom", "يُسترد ٥٠٪ عند الإلغاء قبل ٣ أيام");
  assert.equal(custom.cancellationWindowEnabled, true);
  assert.equal(custom.bookingPolicyText, "يُسترد ٥٠٪ عند الإلغاء قبل ٣ أيام");
  assert.equal(detectCancellationPreset(custom), "custom");
});

test("formatCancellationPolicySummary uses Arabic numerals and explicit non-cancellable fallback", () => {
  assert.deepEqual(formatCancellationPolicySummary(null), {
    enabled: false,
    badge: "غير قابل للإلغاء",
    text: NON_CANCELLABLE_POLICY_TEXT,
  });
  assert.deepEqual(
    formatCancellationPolicySummary({ cancellationWindowEnabled: true, cancellationWindowHours: 48, bookingPolicyText: null }),
    {
      enabled: true,
      badge: "الإلغاء متاح",
      text: "إلغاء مجاني قبل الموعد بـ ٤٨ ساعة",
    },
  );
});
