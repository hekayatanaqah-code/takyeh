export interface OwnerPreviewTarget {
  primaryPropertyId?: number | null;
  primaryServiceId?: number | null;
  primaryServiceSubmissionId?: number | null;
}

export interface OwnerPreviewLink {
  href: string;
  label: string;
  title: string;
}

/**
 * Resolves the admin Owners Management preview link.
 * Properties open /chalets/:id; owner services open /providers/:id
 * (or /providers/:submissionId?source=submission when pending review).
 */
export function resolveOwnerPreviewLink(
  owner: OwnerPreviewTarget,
  base = "",
): OwnerPreviewLink | null {
  const prefix = base.replace(/\/$/, "");
  if (owner.primaryPropertyId) {
    return {
      href: `${prefix}/chalets/${owner.primaryPropertyId}`,
      label: "معاينة العقار",
      title: "معاينة العقار كما يراه العملاء",
    };
  }
  if (owner.primaryServiceId) {
    return {
      href: `${prefix}/providers/${owner.primaryServiceId}`,
      label: "عرض التفاصيل",
      title: "عرض تفاصيل الخدمة",
    };
  }
  if (owner.primaryServiceSubmissionId) {
    return {
      href: `${prefix}/providers/${owner.primaryServiceSubmissionId}?source=submission`,
      label: "عرض التفاصيل",
      title: "معاينة طلب الخدمة",
    };
  }
  return null;
}
