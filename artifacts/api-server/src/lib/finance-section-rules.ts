/** Pure rules of the per-owner "financial & administrative" section switch. */
export const FINANCE_TRIAL_DAYS = 30;

export type FinanceSectionRecord = {
  enabled: boolean;
  approvedAt: string | null;
  /** Set once. Keeping it after disable/expiry is what prevents a second free trial. */
  trialStartedAt: string | null;
  trialEndsAt: string | null;
};

export type FinanceSectionState = "legacy" | "default_off" | "off" | "trial" | "trial_expired" | "approved";

export type FinanceSection = {
  state: FinanceSectionState;
  /** Whether the owner sees the section at all. */
  visible: boolean;
  /** Trial/approval open the section even when the base plan is bookings-only. */
  grantsAccess: boolean;
  trialUsed: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  approvedAt: string | null;
};

export type FinanceSectionAction = "enable" | "disable" | "approve";

export function resolveFinanceSection(
  record: FinanceSectionRecord | null,
  isNewOwner: boolean,
  now = new Date(),
): FinanceSection {
  const state: FinanceSectionState = !record ? (isNewOwner ? "default_off" : "legacy")
    : !record.enabled ? "off"
    : record.approvedAt ? "approved"
    : record.trialEndsAt && new Date(record.trialEndsAt) > now ? "trial" : "trial_expired";
  return {
    state,
    visible: state === "legacy" || state === "trial" || state === "approved",
    grantsAccess: state === "trial" || state === "approved",
    trialUsed: !!record?.trialStartedAt,
    trialStartedAt: record?.trialStartedAt ?? null,
    trialEndsAt: record?.trialEndsAt ?? null,
    approvedAt: record?.approvedAt ?? null,
  };
}

/** Returns null when "enable" would hand out a second free trial. */
export function applyFinanceSectionAction(
  record: FinanceSectionRecord | null,
  action: FinanceSectionAction,
  now = new Date(),
): FinanceSectionRecord | null {
  const current: FinanceSectionRecord = record
    ?? { enabled: false, approvedAt: null, trialStartedAt: null, trialEndsAt: null };
  if (action === "disable") return { ...current, enabled: false, approvedAt: null };
  if (action === "approve") return { ...current, enabled: true, approvedAt: current.approvedAt ?? now.toISOString() };
  if (current.approvedAt) return { ...current, enabled: true };
  if (!current.trialStartedAt) {
    return {
      ...current,
      enabled: true,
      trialStartedAt: now.toISOString(),
      trialEndsAt: new Date(now.getTime() + FINANCE_TRIAL_DAYS * 86_400_000).toISOString(),
    };
  }
  if (current.trialEndsAt && new Date(current.trialEndsAt) > now) return { ...current, enabled: true };
  return null;
}
