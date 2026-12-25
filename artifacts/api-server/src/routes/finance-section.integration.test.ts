import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { pool } from "@workspace/db";
import { createSession, deleteSession } from "../lib/auth";
import { changeOwnerFinanceSection, FinanceTrialUsedError, ownerFinanceSection } from "../lib/finance-section";
import app from "../app";

/* Creates one isolated owner in the development database and removes it afterwards. */
const prefix = `qa-finance-switch-${randomBytes(5).toString("hex")}`;
let applicationId = 0, ownerId = "", sid = "", origin = "", server: Server;
const query = async (text: string, args: unknown[] = []) => (await pool.query(text, args)).rows;
async function call(path: string, method = "GET", body?: unknown) {
  const response = await fetch(`${origin}/api${path}`, {
    method, headers: { Cookie: `sid=${sid}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() as any };
}

before(async () => {
  assert.ok(!new URL(process.env.DATABASE_URL!).hostname.startsWith("dpg-"), "Never run against production");
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  await ownerFinanceSection(`${prefix}-boundary`);
  applicationId = (await query(`INSERT INTO owner_applications(full_name,business_name,business_type,phone,email,password_hash,status,phone_verified,phone_verified_at,email_verified)
    VALUES($1,$1,'chalet',$2,$3,'fixture-no-login','approved',true,now(),true) RETURNING id`,
    [prefix, `05${Date.now().toString().slice(-8)}`, `${prefix}@example.invalid`]))[0].id;
  ownerId = `owner_${applicationId}`;
  await query("INSERT INTO owner_account_links(user_id,owner_application_id) VALUES($1,$2)", [prefix, applicationId]);
  sid = await createSession({ user: { id: prefix, email: `${prefix}@example.invalid`, firstName: prefix,
    lastName: null, profileImageUrl: null }, ownerApplicationId: applicationId, access_token: "integration-test" });
});

after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  if (sid) await deleteSession(sid);
  if (applicationId) {
    await query("DELETE FROM site_settings WHERE key = ANY($1)",
      [[`owner_finance_section:${ownerId}`, `owner_finance_section:${prefix}`]]);
    await query("DELETE FROM owner_subscriptions WHERE owner_id = ANY($1)", [[ownerId, prefix]]);
    await query("DELETE FROM owner_account_links WHERE owner_application_id=$1", [applicationId]);
    await query("DELETE FROM owner_applications WHERE id=$1 AND full_name=$2", [applicationId, prefix]);
  }
  await pool.end();
});

const financePaths = ["/owner/expenses", "/owner/staff", "/owner/salary-logs", "/owner/transaction-history",
  "/owner/financial-summary", "/owner/reports", "/owner/Expenses", "/owner/STAFF"];

test("a new owner cannot reach any finance route directly but keeps bookings", async () => {
  for (const path of financePaths) {
    const response = await call(path);
    assert.equal(response.status, 403, path);
    assert.equal(response.body.financeSectionDisabled, true, path);
  }
  assert.equal((await call("/owner/bookings")).status, 200);
  assert.equal((await call("/owner/plan-limits")).body.financeSection.visible, false);
});

test("an owner cannot switch the section on, and the admin route requires an admin", async () => {
  // A throwaway session: the admin middleware may end a non-admin session.
  const intruder = await createSession({ user: { id: prefix, email: `${prefix}@example.invalid`, firstName: prefix,
    lastName: null, profileImageUrl: null }, ownerApplicationId: applicationId, access_token: "integration-test" });
  const response = await fetch(`${origin}/api/admin/owners/${ownerId}/finance-section`, {
    method: "POST", headers: { Cookie: `sid=${intruder}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "approve" }),
  });
  await deleteSession(intruder);
  assert.ok([401, 403].includes(response.status));
  assert.equal((await ownerFinanceSection(ownerId)).visible, false);
});

test("approval opens the routes on an active plan and disabling closes them again", async () => {
  await changeOwnerFinanceSection(ownerId, "approve");
  await call("/owner/plan-limits");
  await query("UPDATE owner_subscriptions SET status='active', expires_at=now()+interval '5 days' WHERE owner_id = ANY($1)", [[ownerId, prefix]]);
  assert.equal((await call("/owner/expenses")).status, 200);
  await changeOwnerFinanceSection(ownerId, "disable");
  assert.equal((await call("/owner/expenses")).status, 403);
});

test("the free trial is stored once and cannot be granted again after it ends", async () => {
  const trial = await changeOwnerFinanceSection(ownerId, "enable");
  assert.equal(trial.state, "trial");
  await changeOwnerFinanceSection(ownerId, "disable");
  assert.equal((await changeOwnerFinanceSection(ownerId, "enable")).trialEndsAt, trial.trialEndsAt);
  await query(`UPDATE site_settings SET value = jsonb_set(value::jsonb, '{trialEndsAt}', '"2000-01-01T00:00:00.000Z"')::text
    WHERE key = ANY($1)`, [[`owner_finance_section:${ownerId}`, `owner_finance_section:${prefix}`]]);
  assert.equal((await ownerFinanceSection(ownerId)).state, "trial_expired");
  assert.equal((await call("/owner/expenses")).status, 403);
  await assert.rejects(changeOwnerFinanceSection(ownerId, "enable"), FinanceTrialUsedError);
});
