import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import bcrypt from "bcryptjs";
import { pool } from "@workspace/db";
import { changeOwnerFinanceSection } from "../lib/finance-section";
import app from "../app";

/* Two isolated owners in the development database, removed afterwards. */
const prefix = `qa-staffgate-${randomBytes(5).toString("hex")}`;
const password = randomBytes(12).toString("base64url");
const owners = [0, 1].map(index => ({ id: `${prefix}-${index}`, application: 0, submission: 0, chalet: 0, booking: 0 }));
const [mine, other] = owners;
let origin = "", server: Server;
const query = async (text: string, args: unknown[] = []) => (await pool.query(text, args)).rows;

async function staff(name: string, permissions: Record<string, boolean>) {
  const username = `${prefix}${name}`.replace(/-/g, "");
  await query(`INSERT INTO owner_staff(owner_id,name,username,password_hash,base_salary,is_active,permissions)
    VALUES($1,$2,$3,$4,0,true,$5)`, [mine.id, prefix, username, await bcrypt.hash(password, 4), JSON.stringify(permissions)]);
  const login = await fetch(`${origin}/api/staff/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(value => value.startsWith("staff_sid="))!.split(";")[0];
  return async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`${origin}/api${path}`, {
      method, headers: { Cookie: cookie, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
}

before(async () => {
  assert.ok(!new URL(process.env.DATABASE_URL!).hostname.startsWith("dpg-"), "Never run against production");
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  for (const [index, owner] of owners.entries()) {
    owner.application = (await query(`INSERT INTO owner_applications(full_name,business_name,business_type,phone,email,password_hash,status)
      VALUES($1,$1,'chalet',$2,$3,'fixture-no-login','approved') RETURNING id`,
      [prefix, `05${index}${Date.now().toString().slice(-7)}`, `${owner.id}@example.invalid`]))[0].id;
    await query("INSERT INTO owner_account_links(user_id,owner_application_id) VALUES($1,$2)", [owner.id, owner.application]);
    await query("INSERT INTO owner_subscriptions(owner_id,plan,status,expires_at) VALUES($1,'monthly','active',now()+interval '5 days')", [owner.id]);
    owner.submission = (await query(`INSERT INTO chalet_submissions(owner_id,name_ar,whatsapp_number,location,description_ar,price_per_night,status)
      VALUES($1,$2,'0500000000','اختبار','فحص',100,'approved') RETURNING id`, [owner.id, owner.id]))[0].id;
    owner.chalet = (await query(`INSERT INTO chalets(owner_id,submission_id,name_ar,description_ar,location,price_per_night,whatsapp_number)
      VALUES($1,$2,$3,'فحص','اختبار',100,'0500000000') RETURNING id`, [owner.id, owner.submission, owner.id]))[0].id;
    owner.booking = (await query(`INSERT INTO owner_bookings(owner_id,submission_id,client_name,booking_date,total_price)
      VALUES($1,$2,$3,'2030-01-01',100) RETURNING id`, [owner.id, owner.submission, owner.id]))[0].id;
  }
});

after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  for (const owner of owners.filter(item => item.application)) {
    const keys = [owner.id, `owner_${owner.application}`];
    await query("DELETE FROM site_settings WHERE key = ANY($1)", [keys.map(key => `owner_finance_section:${key}`)]);
    for (const table of ["staff_sessions", "owner_staff", "chalet_availability", "owner_bookings", "chalets",
      "chalet_submissions", "owner_subscriptions"]) await query(`DELETE FROM ${table} WHERE owner_id = ANY($1)`, [keys]);
    await query("DELETE FROM owner_account_links WHERE owner_application_id=$1", [owner.application]);
    await query("DELETE FROM owner_applications WHERE id=$1 AND full_name=$2", [owner.application, prefix]);
  }
  await pool.end();
});

test("a booking employee sees only their own owner's records", async () => {
  const call = await staff("book", { bookingsControl: true });
  for (const path of ["/owner/bookings", "/owner/chalets", "/submissions", "/submissions/mine", "/owner/plan-limits", "/owner/profile"]) {
    const response = await call(path);
    assert.equal(response.status, 200, path);
    assert.ok(!JSON.stringify(response.body).includes(other.id), path);
  }
  assert.deepEqual((await call("/owner/bookings")).body.map((row: any) => row.id), [mine.booking]);
  assert.equal((await call("/owner/profile")).body.email, undefined);
  for (const [path, method, body] of [
    [`/owner/bookings/${other.booking}`, "PATCH", { notes: "x" }],
    [`/owner/bookings/${other.booking}`, "DELETE", undefined],
    [`/owner/bookings/${other.booking}/payments`, "POST", { amount: 1 }],
    [`/owner/submission-addons/${other.submission}`, "GET", undefined],
    [`/owner/price-quote?submissionId=${other.submission}&date=2030-01-01&period=full_day`, "GET", undefined],
    ["/owner/mark-cash-deposited", "POST", { amount: 1, bookingId: other.booking }],
  ] as const) assert.equal((await call(path, method, body)).status, 403, `${method} ${path}`);
});

test("another owner's property cannot be named even with the right permission", async () => {
  const call = await staff("avail", { availabilityControl: true, chaletManagement: true });
  const block = { chaletId: other.chalet, dateStr: "2030-02-01", periodFullDay: true };
  assert.equal((await call("/owner/availability", "POST", block)).status, 403);
  const range = { chaletId: other.chalet, startDate: "2030-02-01", endDate: "2030-02-02" };
  assert.equal((await call("/owner/availability/bulk", "POST", range)).status, 403);
  assert.equal((await call("/owner/availability/range", "DELETE", range)).status, 403);
  assert.equal((await call(`/owner/availability?chaletId=${other.chalet}`)).status, 403);
  const [row] = await query(`INSERT INTO chalet_availability(chalet_id,owner_id,date_str,period_full_day)
    VALUES($1,$2,'2030-02-03',true) RETURNING id`, [other.chalet, other.id]);
  assert.equal((await call(`/owner/availability/${row.id}`, "DELETE")).status, 404);
  assert.equal((await call(`/owner/chalets/${other.chalet}/pause`, "PATCH", { clear: true })).status, 403);
  assert.equal((await call(`/owner/submissions/${other.submission}`)).status, 403);
  assert.equal((await call(`/owner/submissions/${mine.submission}`)).status, 200);
});

test("owner-only and unlisted actions stay closed, whatever the employee's permissions", async () => {
  const all = Object.fromEntries(["dashboardAccess", "bookingsControl", "financialAccess", "insuranceManagement",
    "chaletManagement", "pricingControl", "availabilityControl", "customerData", "accountSettings"].map(key => [key, true]));
  const call = await staff("all", all);
  for (const [path, method] of [["/owner/staff", "GET"], ["/owner/salary-logs", "GET"], ["/owner/subscription", "GET"],
    ["/owner/wallet", "GET"], ["/owner/quick-sales", "GET"], ["/owner/notifications", "GET"], ["/owner/expenses", "POST"],
    [`/owner/chalets/${mine.chalet}`, "DELETE"], ["/owner/profile", "PUT"], ["/owner/Bookings", "GET"]]) {
    assert.equal((await call(path, method)).status, 403, `${method} ${path}`);
  }
});

test("the owner's financial section switch also governs the employee", async () => {
  const call = await staff("fin", { financialAccess: true });
  const none = await staff("none", {});
  const paths = ["/owner/expenses", "/owner/Expenses", "/owner/transaction-history", "/owner/financial-summary",
    "/owner/bookings", "/owner/booking-payments", "/owner/cash-deposit-logs"];
  for (const path of paths) assert.equal((await call(path)).status, 403, `hidden ${path}`);
  await changeOwnerFinanceSection(mine.id, "approve");
  for (const path of paths.filter(path => path !== "/owner/Expenses")) assert.equal((await call(path)).status, 200, `enabled ${path}`);
  assert.equal((await none("/owner/expenses")).status, 403);
  await changeOwnerFinanceSection(mine.id, "disable");
  for (const path of paths) assert.equal((await call(path)).status, 403, `disabled ${path}`);
});

test("a disabled employee loses access immediately", async () => {
  const call = await staff("off", { bookingsControl: true });
  assert.equal((await call("/owner/bookings")).status, 200);
  await query("UPDATE owner_staff SET is_active=false WHERE username=$1", [`${prefix}off`.replace(/-/g, "")]);
  assert.equal((await call("/owner/bookings")).status, 401);
  assert.equal((await call("/submissions")).status, 401);
});
