/** What an owner's employee may call under /api/owner. Anything not listed is refused. */
export type StaffPerm =
  | "dashboardAccess" | "bookingsControl" | "financialAccess" | "insuranceManagement"
  | "chaletManagement" | "pricingControl" | "availabilityControl" | "customerData";

const book: StaffPerm = "bookingsControl";
const fin: StaffPerm = "financialAccess";
const ins: StaffPerm = "insuranceManagement";
const chalet: StaffPerm = "chaletManagement";
const price: StaffPerm = "pricingControl";
const avail: StaffPerm = "availabilityControl";
const cust: StaffPerm = "customerData";
const stats: StaffPerm = "dashboardAccess";

/* [methods, path, any-of permissions]; an empty list means any signed-in employee. */
const RULES: Array<[string, RegExp, StaffPerm[]]> = [
  ["GET", /^\/(impersonation-mode|plan-limits|profile|chalets|section-guides)$/, []],

  ["GET", /^\/bookings$/, [book, fin]],
  ["GET", /^\/bookings\/cancelled$/, [book, fin]],
  ["GET", /^\/bookings\/stats$/, [book, stats]],
  ["GET", /^\/(bookings\/(archive|reschedule-log|lookup)|customers\/lookup|message-settings)$/, [book]],
  ["POST", /^\/(bookings|bookings\/\d+\/payments|mark-cash-deposited)$/, [book]],
  ["PATCH", /^\/bookings\/\d+$/, [book, ins]],
  ["DELETE", /^\/bookings\/\d+(\/payments\/\d+)?$/, [book]],
  ["GET", /^\/(booking-payments|cash-deposit-logs)$/, [book, fin]],
  ["GET", /^\/deposits$/, [ins]],

  ["GET", /^\/availability$/, [book, avail, chalet]],
  ["POST", /^\/availability(\/bulk)?$/, [avail]],
  ["DELETE", /^\/availability\/(range|\d+)$/, [avail]],

  ["GET", /^\/(price-quote|submission-addons\/\d+)$/, [book, price]],
  ["GET", /^\/(seasons|global-seasons)$/, [book, price]],
  ["POST", /^\/seasons$/, [price]],
  ["PUT,DELETE", /^\/seasons\/\d+$/, [price]],
  ["PATCH", /^\/global-seasons\/\d+$/, [price]],
  ["GET,POST", /^\/offers$/, [price]],
  ["PATCH,DELETE", /^\/offers\/\d+$/, [price]],

  ["PATCH", /^\/chalets\/\d+\/(pause|toggle-active|times|buffer-policy)$/, [chalet]],
  ["GET,POST", /^\/chalets\/\d+\/services$/, [chalet]],
  ["PATCH,DELETE", /^\/chalets\/\d+\/services\/\d+$/, [chalet]],
  ["GET", /^\/submissions\/\d+$/, [chalet]],

  ["GET", /^\/customers(\/(?!lookup$)[^/]+)?$/, [cust]],
  ["PUT", /^\/customers\/[^/]+(\/note)?$/, [cust]],
  ["GET", /^\/crm\/(profile|customers|history)$/, [cust]],
  ["GET", /^\/(reviews|review-invitations)$/, [cust]],
  ["POST", /^\/reviews\/\d+\/(reply|report)$/, [cust]],
  ["POST", /^\/review-invite$/, [cust, book]],
  ["DELETE", /^\/review-invitations\/\d+$/, [cust]],
  ["PATCH", /^\/chalets\/\d+\/review-template$/, [cust]],

  // Financial section: read only. The owner's section switch is enforced separately.
  ["GET", /^\/(reports|reports\/archive|report-years|yearly-summary|yearly-summary-hijri|service-revenue-summary|transaction-history|expenses|financial-summary|future-cash-summary|refunds)$/, [fin]],
];

const INSURANCE_RETURN = ["insuranceRefunded", "insuranceDeducted", "insuranceDeductReason", "insuranceProofImages"];
const INSURANCE_RECEIPT = ["insuranceReceived", "insurancePaymentMethod"];

/**
 * Returns whether the employee may make this call, and whether the only thing
 * allowing it is the financial permission (so a hidden section must refuse it).
 */
export function staffRouteAccess(
  method: string,
  path: string,
  permissions: Partial<Record<string, boolean>>,
  bodyKeys: string[] = [],
): { allowed: boolean; financeOnly: boolean } {
  const denied = { allowed: false, financeOnly: false };
  const rule = RULES.find(([methods, pattern]) => methods.split(",").includes(method) && pattern.test(path));
  if (!rule) return denied;
  const has = (perm: StaffPerm) => permissions[perm] === true;
  // A booking update is split by field: returning a deposit is not a booking edit.
  if (method === "PATCH" && /^\/bookings\/\d+$/.test(path)) {
    const needsReturn = bodyKeys.some(key => INSURANCE_RETURN.includes(key));
    const needsBooking = !bodyKeys.length
      || bodyKeys.some(key => !INSURANCE_RETURN.includes(key) && !INSURANCE_RECEIPT.includes(key));
    const allowed = (!needsReturn || has(ins)) && (!needsBooking || has(book)) && (has(book) || has(ins));
    return { allowed, financeOnly: false };
  }
  const granted = rule[2].filter(has);
  if (rule[2].length && !granted.length) return denied;
  return { allowed: true, financeOnly: granted.length > 0 && granted.every(perm => perm === fin) };
}
