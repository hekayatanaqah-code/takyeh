import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { after, before, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import { createSession } from "../lib/auth";
import { db, pool, serviceCategoriesTable, serviceProviderSubmissionsTable, serviceProvidersTable, sessionsTable } from "@workspace/db";

let server: Server;
let baseUrl: string;
let sessionId: string;
const submissionIds: number[] = [];
const categoryKeys: string[] = [];
const originalAdminUserId = process.env.ADMIN_USER_ID;
// Arabic-only names, unique per run.
const unique = () => [...randomUUID().replace(/-/g, "").slice(0, 10)].map(c => "ابتثجحخدذرزسشصض"[parseInt(c, 16) % 15]).join("");

async function service(category: string) {
  const [submission] = await db.insert(serviceProviderSubmissionsTable).values({
    ownerId: `category-owner-${randomUUID()}`, businessName: `اختبار فئة ${randomUUID()}`, category,
    city: "الرس", whatsappNumber: "0500000000", status: "approved",
  }).returning();
  submissionIds.push(submission.id);
  await db.insert(serviceProvidersTable).values({
    submissionId: submission.id, ownerId: submission.ownerId, businessName: submission.businessName,
    category, city: "الرس", whatsappNumber: "0500000000", isActive: false,
  });
  return submission.id;
}
const resolve = (id: number, body: unknown, session = sessionId) => fetch(`${baseUrl}/api/admin/service-submissions/${id}/category`, {
  method: "POST", headers: { authorization: `Bearer ${session}`, "content-type": "application/json" }, body: JSON.stringify(body),
});
async function stored(id: number) {
  const [submission] = await db.select().from(serviceProviderSubmissionsTable).where(eq(serviceProviderSubmissionsTable.id, id));
  const [provider] = await db.select().from(serviceProvidersTable).where(eq(serviceProvidersTable.submissionId, id));
  assert.equal(provider.category, submission.category);
  assert.equal(submission.status, "approved");
  assert.equal(provider.isActive, false, "classification must not publish a paused service");
  return submission.category;
}

before(async () => {
  process.env.ADMIN_USER_ID = `category-admin-${randomUUID()}`;
  sessionId = await createSession({
    user: { id: process.env.ADMIN_USER_ID, email: null, firstName: null, lastName: null, profileImageUrl: null },
    access_token: "integration-test",
  });
  server = createServer(app);
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

it("adopts a typed category for every service using that name and exposes it to search", async () => {
  const name = `تجهيز ${unique()}`;
  const first = await service(name), second = await service(name);
  const response = await resolve(first, { action: "adopt" });
  assert.equal(response.status, 200);
  const { categoryKey } = await response.json() as { categoryKey: string };
  categoryKeys.push(categoryKey);
  assert.equal(await stored(first), categoryKey);
  assert.equal(await stored(second), categoryKey);
  const options = await (await fetch(`${baseUrl}/api/providers/search-options`)).json() as { categories: Array<{ key: string; labelAr: string }> };
  assert.equal(options.categories.find(c => c.key === categoryKey)?.labelAr, name);
  assert.equal((await resolve(first, { action: "adopt" })).status, 409);
});

it("links one service to an approved category and rejects unknown targets and anonymous callers", async () => {
  const key = `test_${randomUUID()}`;
  await db.insert(serviceCategoriesTable).values({ key, labelAr: `ضيافة ${unique()}` });
  categoryKeys.push(key);
  const name = `بوفيه ${unique()}`;
  const first = await service(name), second = await service(name);
  assert.ok([401, 403].includes((await resolve(first, { action: "link", categoryKey: key }, "none")).status));
  assert.equal((await resolve(first, { action: "link", categoryKey: "missing" })).status, 400);
  assert.equal(await stored(first), name);
  assert.equal((await resolve(first, { action: "link", categoryKey: key })).status, 200);
  assert.equal(await stored(first), key);
  assert.equal(await stored(second), name);
});

after(async () => {
  if (submissionIds.length) {
    await db.delete(serviceProvidersTable).where(inArray(serviceProvidersTable.submissionId, submissionIds));
    await db.delete(serviceProviderSubmissionsTable).where(inArray(serviceProviderSubmissionsTable.id, submissionIds));
  }
  if (categoryKeys.length) await db.delete(serviceCategoriesTable).where(inArray(serviceCategoriesTable.key, categoryKeys));
  if (sessionId) await db.delete(sessionsTable).where(eq(sessionsTable.sid, sessionId));
  process.env.ADMIN_USER_ID = originalAdminUserId;
  await new Promise<void>(done => server.close(() => done()));
  await pool.end();
});
