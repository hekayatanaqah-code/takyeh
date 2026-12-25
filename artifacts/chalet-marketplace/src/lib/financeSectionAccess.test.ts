import { test } from "node:test";
import assert from "node:assert/strict";
import { financialManagementAllowed } from "./dashboardActivity";

test("the owner switch hides finance, and a trial or approval opens it on a bookings-only plan", () => {
  const full = { active: true, scope: "full" as const };
  const bookingsOnly = { active: true, scope: "property" as const };
  assert.equal(financialManagementAllowed({ ...full, financeSection: { visible: false, grantsAccess: false } }), false);
  assert.equal(financialManagementAllowed({ ...full, freeAccess: { active: true }, financeSection: { visible: false, grantsAccess: false } }), false);
  assert.equal(financialManagementAllowed({ ...bookingsOnly, financeSection: { visible: true, grantsAccess: true } }), true);
  assert.equal(financialManagementAllowed({ ...bookingsOnly, financeSection: { visible: true, grantsAccess: false } }), false);
});
