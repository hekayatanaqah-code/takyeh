import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { pool } from "@workspace/db";
import { createSession, deleteSession } from "../lib/auth";
import app from "../app";

/* Two isolated owners in the development database, removed afterwards. */
const prefix = `qa-avail-${randomBytes(5).toString("hex")}`;
const owners = [0, 1].map(index => ({ id: `${prefix}-${index}`, application: 0, chalet: 0, row: 0, sid: "" }));
const [attacker, victim] = owners;
let origin = "", server: Server;
const query = async (text: string, args: unknown[] = []) => (await pool.query(text, args)).rows;
const day = (date: string) => ({ chaletId: victim.chalet, dateStr: date, periodFullDay: true });
const victimRows = () => query("SELECT id, date_str, notes, period_full_day FROM chalet_availability WHERE chalet_id=$1 ORDER BY date_str", [victim.chalet]);

async function call(owner: typeof attacker, path: string, method = "GET", body?: unknown) {
  const response = await fetch(`${origin}/api/owner${path}`, {
    method, headers: { Cookie: `sid=${owner.sid}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json().catch(() => null) as any };
}

before(async () => {
  assert.ok(!new URL(process.env.DATABASE_URL!).hostname.startsWith("dpg-"), "Never run against production");
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  for (const [index, owner] of owners.entries()) {
    owner.application = (await query(`INSERT INTO owner_applications(full_name,business_name,business_type,phone,email,password_hash,status,phone_verified,phone_verified_at,email_verified)
      VALUES($1,$1,'chalet',$2,$3,'fixture-no-login','approved',true,now(),true) RETURNING id`,
      [prefix, `05${index}${Date.now().toString().slice(-7)}`, `${owner.id}@example.invalid`]))[0].id;
    await query("INSERT INTO owner_account_links(user_id,owner_application_id) VALUES($1,$2)", [owner.id, owner.application]);
    // The second property is stored under the legacy owner_N identity of the same account.
    const stored = index ? `owner_${owner.application}` : owner.id;
    const submission = (await query(`INSERT INTO chalet_submissions(owner_id,name_ar,whatsapp_number,location,description_ar,price_per_night,status)
      VALUES($1,$2,'0500000000','اختبار','فحص',100,'approved') RETURNING id`, [stored, owner.id]))[0].id;
    owner.chalet = (await query(`INSERT INTO chalets(owner_id,submission_id,name_ar,description_ar,location,price_per_night,whatsapp_number)
      VALUES($1,$2,$3,'فحص','اختبار',100,'0500000000') RETURNING id`, [stored, submission, owner.id]))[0].id;
    owner.sid = await createSession({ user: { id: owner.id, email: `${owner.id}@example.invalid`, firstName: prefix,
      lastName: null, profileImageUrl: null }, ownerApplicationId: owner.application, access_token: "integration-test" });
  }
  victim.row = (await query(`INSERT INTO chalet_availability(chalet_id,owner_id,date_str,period_full_day,notes)
    VALUES($1,$2,'2030-03-01',true,'إغلاق المالك') RETURNING id`, [victim.chalet, victim.id]))[0].id;
});

after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  for (const owner of owners.filter(item => item.application)) {
    if (owner.sid) await deleteSession(owner.sid);
    const keys = [owner.id, `owner_${owner.application}`];
    if (owner.chalet) await query("DELETE FROM chalet_availability WHERE chalet_id=$1", [owner.chalet]);
    for (const table of ["chalets", "chalet_submissions", "owner_subscriptions"]) {
      await query(`DELETE FROM ${table} WHERE owner_id = ANY($1)`, [keys]);
    }
    await query("DELETE FROM site_settings WHERE key = ANY($1)", [keys.map(key => `owner_finance_section:${key}`)]);
    await query("DELETE FROM owner_account_links WHERE owner_application_id=$1", [owner.application]);
    await query("DELETE FROM owner_applications WHERE id=$1 AND full_name=$2", [owner.application, prefix]);
  }
  await pool.end();
});

test("an owner cannot close, reopen, edit or read another owner's property", async () => {
  const before = await victimRows();
  for (const [path, method, body] of [
    ["/availability", "POST", day("2030-03-02")],
    ["/availability", "POST", { ...day("2030-03-01"), periodFullDay: false }],
    ["/availability/bulk", "POST", { chaletId: victim.chalet, startDate: "2030-03-01", endDate: "2030-03-03" }],
    ["/availability/range", "DELETE", { chaletId: victim.chalet, startDate: "2030-03-01", endDate: "2030-03-31" }],
    [`/availability?chaletId=${victim.chalet}`, "GET", undefined],
  ] as const) assert.equal((await call(attacker, path, method, body)).status, 403, `${method} ${path}`);
  assert.equal((await call(attacker, `/availability/${victim.row}`, "DELETE")).status, 404);
  assert.deepEqual((await call(attacker, "/availability")).body, []);
  assert.deepEqual(await victimRows(), before);
});

test("unknown and malformed identifiers are refused", async () => {
  const block = { chaletId: 2147483000, startDate: "2030-03-01", endDate: "2030-03-02" };
  assert.equal((await call(attacker, "/availability/bulk", "POST", block)).status, 404);
  assert.equal((await call(attacker, "/availability/abc", "DELETE")).status, 404);
  assert.equal((await call(attacker, "/availability?chaletId=abc")).status, 404);
});

test("the real owner keeps full control, including under the legacy identity", async () => {
  assert.equal((await call(victim, "/availability", "POST", { ...day("2030-04-01"), notes: "إغلاق المالك" })).status, 201);
  assert.equal((await call(victim, "/availability/bulk", "POST", { chaletId: victim.chalet, startDate: "2030-04-02", endDate: "2030-04-03" })).status, 201);
  assert.equal((await call(victim, `/availability?chaletId=${victim.chalet}`)).body.length, 4);
  assert.equal((await call(victim, `/availability/${victim.row}`, "DELETE")).status, 200);
  assert.equal((await call(victim, "/availability/range", "DELETE", { chaletId: victim.chalet, startDate: "2030-04-01", endDate: "2030-04-30" })).status, 200);
  assert.deepEqual(await victimRows(), []);
});

test("the owner can see and remove a block another account left on their property", async () => {
  const [planted] = await query(`INSERT INTO chalet_availability(chalet_id,owner_id,date_str,period_full_day,notes)
    VALUES($1,$2,'2030-05-01',true,'foreign') RETURNING id`, [victim.chalet, attacker.id]);
  assert.equal((await call(attacker, `/availability/${planted.id}`, "DELETE")).status, 404);
  assert.equal((await call(victim, `/availability?chaletId=${victim.chalet}`)).body.length, 1);
  assert.equal((await call(victim, `/availability/${planted.id}`, "DELETE")).status, 200);
});
