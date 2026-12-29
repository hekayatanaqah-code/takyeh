import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { after, before, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import { createSession } from "../lib/auth";
import { db, pool, serviceCategoriesTable, serviceSubcategoriesTable, serviceProviderSubmissionsTable, serviceProvidersTable, sessionsTable } from "@workspace/db";

let server: Server;
let baseUrl: string;
let admin: string;
let owner: string;
const ownerId = `subcategory-owner-${randomUUID()}`;
const originalAdminUserId = process.env.ADMIN_USER_ID;
const key = `test_${randomUUID()}`;
const otherKey = `test_${randomUUID()}`;
const sessions: string[] = [];
let submissionId: number;
let providerId: number;
let applicationId: number;
const unique = () => [...randomUUID().replace(/-/g, "").slice(0, 10)].map(c => "ابتثجحخدذرزسشصض"[parseInt(c, 16) % 15]).join("");

const login = async (id: string) => {
  const sid = await createSession({ user: { id, email: null, firstName: null, lastName: null, profileImageUrl: null }, access_token: "integration-test" });
  sessions.push(sid);
  return sid;
};
const call = (path: string, method = "GET", body?: unknown, session = admin) => fetch(`${baseUrl}/api${path}`, {
  method, headers: { authorization: `Bearer ${session}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
});
const stored = async () => {
  const [submission] = await db.select().from(serviceProviderSubmissionsTable).where(eq(serviceProviderSubmissionsTable.id, submissionId));
  const [provider] = await db.select().from(serviceProvidersTable).where(eq(serviceProvidersTable.submissionId, submissionId));
  return { submission, provider };
};
const create = async (categoryKey: string, labelAr: string) => {
  const response = await call("/admin/service-subcategories", "POST", { categoryKey, labelAr });
  assert.equal(response.status, 201);
  return (await response.json() as { id: number }).id;
};
const publicIds = async () => (await (await call("/service-subcategories")).json() as Array<{ id: number }>).map(x => x.id);

before(async () => {
  process.env.ADMIN_USER_ID = `subcategory-admin-${randomUUID()}`;
  server = createServer(app);
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  admin = await login(process.env.ADMIN_USER_ID);
  // The session check requires a verified owner account.
  const { rows } = await pool.query(`INSERT INTO owner_applications(full_name,business_name,business_type,phone,email,password_hash,status,phone_verified,phone_verified_at,email_verified)
    VALUES($1,$1,'service',$2,$3,'fixture-no-login','approved',true,now(),true) RETURNING id`,
    [ownerId, `05${Date.now().toString().slice(-8)}`, `${ownerId}@example.invalid`]);
  applicationId = rows[0].id;
  await pool.query("INSERT INTO owner_account_links(user_id,owner_application_id) VALUES($1,$2)", [ownerId, applicationId]);
  owner = await login(ownerId);
  await db.insert(serviceCategoriesTable).values([{ key, labelAr: `ضيافة ${unique()}` }, { key: otherKey, labelAr: `ألعاب ${unique()}` }]);
  const values = { ownerId, businessName: `اختبار تصنيف ${randomUUID()}`, category: key, city: "الرس", whatsappNumber: "0500000000" };
  const [submission] = await db.insert(serviceProviderSubmissionsTable).values({ ...values, status: "approved" }).returning();
  submissionId = submission.id;
  const [provider] = await db.insert(serviceProvidersTable).values({ ...values, submissionId, isActive: false }).returning();
  providerId = provider.id;
});

it("manages subcategories, hides disabled ones and refuses deleting linked ones", async () => {
  const first = await create(key, `بوفيه ${unique()}`);
  const name = `قهوة ${unique()}`;
  const second = await create(key, name);
  assert.equal((await call("/admin/service-subcategories", "POST", { categoryKey: key, labelAr: name })).status, 409);
  assert.ok([401, 403].includes((await call("/admin/service-subcategories", "POST", { categoryKey: key, labelAr: "تمور" }, owner)).status));
  assert.equal((await call("/admin/service-subcategories/reorder", "PATCH", { ids: [second, first] })).status, 200);
  assert.deepEqual((await publicIds()).filter(id => id === first || id === second), [second, first]);

  assert.equal((await call("/admin/service-subcategories/assign", "POST", { submissionIds: [submissionId], subcategoryId: first })).status, 200);
  let rows = await stored();
  assert.equal(rows.submission.subcategoryId, first);
  assert.equal(rows.provider.subcategoryId, first);
  assert.equal(rows.submission.status, "approved");
  assert.equal(rows.provider.isActive, false);

  const overview = await (await call("/admin/service-subcategories")).json() as { subcategories: Array<{ id: number; serviceCount: number }> };
  assert.equal(overview.subcategories.find(s => s.id === first)?.serviceCount, 1);
  assert.equal((await call(`/admin/service-subcategories/${first}`, "DELETE")).status, 409);
  const [category] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.key, key));
  assert.equal((await call(`/admin/service-categories/${category.id}`, "DELETE")).status, 409);
  assert.equal((await call(`/admin/service-subcategories/${first}`, "PATCH", { isActive: false })).status, 200);
  assert.ok(!(await publicIds()).includes(first));
  assert.equal((await stored()).provider.subcategoryId, first);
  assert.equal((await call(`/admin/service-subcategories/${second}`, "DELETE")).status, 200);
});

it("validates the owner's optional choice and keeps a disabled one that is already saved", async () => {
  const saved = (await stored()).provider.subcategoryId!;
  const foreign = await create(otherKey, `نطيطات ${unique()}`);
  const patch = (body: unknown) => call(`/providers/my/approved/${providerId}`, "PATCH", body, owner);
  assert.equal((await patch({ subcategoryId: foreign })).status, 422);
  assert.equal((await patch({ subcategoryId: saved })).status, 200);
  assert.equal((await patch({ subcategoryId: null })).status, 200);
  assert.equal((await stored()).submission.subcategoryId, null);
  assert.equal((await patch({ subcategoryId: saved })).status, 422, "a disabled choice cannot be newly selected");
});

it("filters public results and moves a service to the target's main category", async () => {
  const target = await create(otherKey, `مائية ${unique()}`);
  assert.equal((await call("/admin/service-subcategories/assign", "POST", { submissionIds: [submissionId], subcategoryId: target })).status, 200);
  const { submission, provider } = await stored();
  assert.equal(submission.category, otherKey);
  assert.equal(provider.category, otherKey);
  assert.equal(provider.subcategoryId, target);
  assert.equal((await call(`/providers?category=${otherKey}&subcategory=${target}`)).status, 200);
});

it("copies the choice to the published service on approval", async () => {
  const choice = await create(key, `تمور ${unique()}`);
  const [submission] = await db.insert(serviceProviderSubmissionsTable).values({
    ownerId, businessName: `اختبار قبول ${randomUUID()}`, category: key, subcategoryId: choice, city: "الرس", whatsappNumber: "0500000000",
  }).returning();
  assert.equal((await call(`/admin/service-submissions/${submission.id}/status`, "PATCH", { status: "approved" })).status, 200);
  const [provider] = await db.select().from(serviceProvidersTable).where(eq(serviceProvidersTable.submissionId, submission.id));
  assert.equal(provider.subcategoryId, choice);
});

after(async () => {
  await db.delete(serviceProvidersTable).where(eq(serviceProvidersTable.ownerId, ownerId));
  await db.delete(serviceProviderSubmissionsTable).where(eq(serviceProviderSubmissionsTable.ownerId, ownerId));
  await db.delete(serviceSubcategoriesTable).where(inArray(serviceSubcategoriesTable.categoryKey, [key, otherKey]));
  await db.delete(serviceCategoriesTable).where(inArray(serviceCategoriesTable.key, [key, otherKey]));
  await db.delete(sessionsTable).where(inArray(sessionsTable.sid, sessions));
  await pool.query("DELETE FROM owner_account_links WHERE user_id=$1", [ownerId]);
  await pool.query("DELETE FROM owner_applications WHERE id=$1", [applicationId]);
  process.env.ADMIN_USER_ID = originalAdminUserId;
  await new Promise<void>(done => server.close(() => done()));
  await pool.end();
});
