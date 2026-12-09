import { inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { siteSettingsTable } from "@workspace/db/schema";
import { writeRecords } from "@workspace/db/mutations";

export const NON_CANCELLABLE_POLICY_TEXT = "لا يتوفر إلغاء للحجز بعد التأكيد (غير قابل للإلغاء)";

export interface CancellationPolicyData {
  cancellationWindowEnabled: boolean;
  cancellationWindowHours: number | null;
  bookingPolicyText: string;
}

export interface CancellationPolicyInput {
  cancellationWindowEnabled?: boolean | null;
  cancellationWindowHours?: number | string | null;
  bookingPolicyText?: string | null;
}

function toArabicDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d);
}

export function defaultEnabledCancellationText(hours: number | null): string {
  if (hours === 24) return "إلغاء مجاني قبل الموعد بـ ٢٤ ساعة";
  if (hours === 48) return "إلغاء مجاني قبل الموعد بـ ٤٨ ساعة";
  if (hours === 168) return "إلغاء مجاني قبل الموعد بـ ٧ أيام";
  if (hours && hours > 0) return `إلغاء مجاني قبل الموعد بـ ${toArabicDigits(hours)} ساعة`;
  return "إلغاء متاح وفق الشروط الموضحة";
}

export function normalizeCancellationPolicyInput(input: CancellationPolicyInput): CancellationPolicyData {
  const enabled = Boolean(input.cancellationWindowEnabled);
  if (!enabled) {
    return {
      cancellationWindowEnabled: false,
      cancellationWindowHours: null,
      bookingPolicyText: NON_CANCELLABLE_POLICY_TEXT,
    };
  }
  const parsedHours =
    input.cancellationWindowHours != null && String(input.cancellationWindowHours).trim() !== ""
      ? Math.max(1, Math.min(720, Math.round(Number(input.cancellationWindowHours))))
      : null;
  const hours = parsedHours != null && Number.isFinite(parsedHours) ? parsedHours : null;
  const trimmedText = (input.bookingPolicyText ?? "").trim();
  const text =
    trimmedText && trimmedText !== NON_CANCELLABLE_POLICY_TEXT
      ? trimmedText
      : defaultEnabledCancellationText(hours);

  return {
    cancellationWindowEnabled: true,
    cancellationWindowHours: hours,
    bookingPolicyText: text,
  };
}

export function resolveCancellationPolicy(input?: CancellationPolicyInput | null): CancellationPolicyData {
  if (!input) {
    return {
      cancellationWindowEnabled: false,
      cancellationWindowHours: null,
      bookingPolicyText: NON_CANCELLABLE_POLICY_TEXT,
    };
  }
  return normalizeCancellationPolicyInput(input);
}

function subPolicyKey(submissionId: number): string {
  return `service_cancellation_policy:sub:${submissionId}`;
}

function providerPolicyKey(providerId: number): string {
  return `service_cancellation_policy:provider:${providerId}`;
}

function parseStoredPolicy(raw: string | null | undefined): CancellationPolicyData | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return normalizeCancellationPolicyInput({
      cancellationWindowEnabled: parsed?.cancellationWindowEnabled,
      cancellationWindowHours: parsed?.cancellationWindowHours,
      bookingPolicyText: parsed?.bookingPolicyText,
    });
  } catch {
    return null;
  }
}

async function savePolicyByKey(key: string, input: CancellationPolicyInput): Promise<CancellationPolicyData> {
  const normalized = normalizeCancellationPolicyInput(input);
  const value = JSON.stringify(normalized);
  await writeRecords(
    db,
    siteSettingsTable,
    { key, value, updatedAt: new Date() },
    {
      conflict: {
        action: "update",
        target: siteSettingsTable.key,
        set: { value, updatedAt: new Date() },
      },
    },
  );
  return normalized;
}

export function saveServiceSubmissionCancellationPolicy(
  submissionId: number,
  input: CancellationPolicyInput,
): Promise<CancellationPolicyData> {
  return savePolicyByKey(subPolicyKey(submissionId), input);
}

export function saveServiceProviderCancellationPolicy(
  providerId: number,
  input: CancellationPolicyInput,
): Promise<CancellationPolicyData> {
  return savePolicyByKey(providerPolicyKey(providerId), input);
}

export async function getServiceSubmissionCancellationPolicies(
  submissionIds: number[],
): Promise<Map<number, CancellationPolicyData>> {
  const map = new Map<number, CancellationPolicyData>();
  const uniqueIds = [...new Set(submissionIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (uniqueIds.length === 0) return map;

  const keys = uniqueIds.map(subPolicyKey);
  const rows = await db
    .select({ key: siteSettingsTable.key, value: siteSettingsTable.value })
    .from(siteSettingsTable)
    .where(inArray(siteSettingsTable.key, keys));

  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  for (const id of uniqueIds) {
    const parsed = parseStoredPolicy(byKey.get(subPolicyKey(id)));
    if (parsed) map.set(id, parsed);
  }
  return map;
}

export async function getServiceProviderCancellationPolicies(
  items: Array<{ providerId: number; submissionId?: number | null }>,
): Promise<Map<number, CancellationPolicyData>> {
  const map = new Map<number, CancellationPolicyData>();
  if (items.length === 0) return map;

  const keys: string[] = [];
  for (const item of items) {
    if (Number.isInteger(item.providerId) && item.providerId > 0) {
      keys.push(providerPolicyKey(item.providerId));
    }
    if (item.submissionId && Number.isInteger(item.submissionId) && item.submissionId > 0) {
      keys.push(subPolicyKey(item.submissionId));
    }
  }
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length === 0) return map;

  const rows = await db
    .select({ key: siteSettingsTable.key, value: siteSettingsTable.value })
    .from(siteSettingsTable)
    .where(inArray(siteSettingsTable.key, uniqueKeys));

  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  for (const item of items) {
    const providerPolicy = parseStoredPolicy(byKey.get(providerPolicyKey(item.providerId)));
    const submissionPolicy = item.submissionId ? parseStoredPolicy(byKey.get(subPolicyKey(item.submissionId))) : null;
    const resolved = providerPolicy ?? submissionPolicy;
    if (resolved) map.set(item.providerId, resolved);
  }
  return map;
}

export async function getServiceProviderCancellationPolicy(
  providerId: number,
  submissionId?: number | null,
): Promise<CancellationPolicyData> {
  const map = await getServiceProviderCancellationPolicies([{ providerId, submissionId }]);
  return map.get(providerId) ?? resolveCancellationPolicy(null);
}
