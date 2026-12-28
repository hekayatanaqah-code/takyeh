import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { after, before, it } from "node:test";
import { eq, inArray, like, or } from "drizzle-orm";
import app from "../app";
import { createSession, deleteSession } from "../lib/auth";
import { db, pool, serviceAppointmentsTable, serviceProvidersTable, siteSettingsTable } from "@workspace/db";

const prefix = `qa-svcterms-${randomUUID()}`;
let server: Server, baseUrl = "", session = "", provider = 0;
let legacy = 0, fresh = 0, open = 0;
const applications: number[] = [];

/* A verified owner account, as the session check requires. */
async function signIn(userId: string, index: number) {
  const { rows } = await pool.query(`INSERT INTO owner_applications(full_name,business_name,business_type,phone,email,password_hash,status,phone_verified,phone_verified_at,email_verified)
    VALUES($1,$1,'service',$2,$3,'fixture-no-login','approved',true,now(),true) RETURNING id`,
    [prefix, `05${index}${Date.now().toString().slice(-7)}`, `${userId}@example.invalid`]);
  applications.push(rows[0].id);
  await pool.query("INSERT INTO owner_account_links(user_id,owner_application_id) VALUES($1,$2)", [userId, rows[0].id]);
  return createSession({ user: { id: userId, email: `${userId}@example.invalid`, firstName: null, lastName: null, profileImageUrl: null },
    ownerApplicationId: rows[0].id, access_token: "integration-test" });
}

async function request(method: string, path: string, body?: object) {
  const response = await fetch(`${baseUrl}/api/providers${path}`, {
    method, headers: { Authorization: `Bearer ${session}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json() as any };
}
const save = async (body: object) => assert.equal((await request("PATCH", `/my/approved/${provider}`, body)).status, 200);
const contract = async (id: number) => {
  const { json } = await request("GET", `/service-contract/${id}`);
  return { terms: json.contractText, policy: json.cancellationPolicyText, signature: json.includeElectronicSignature };
};
const policy = (bookingPolicyText: string) => ({ cancellationWindowEnabled: true, cancellationWindowHours: null, bookingPolicyText });

before(async () => {
  assert.ok(!new URL(process.env.DATABASE_URL!).hostname.startsWith("dpg-"), "Never run against production");
  session = await signIn(prefix, 0);
  [{ id: provider }] = await db.insert(serviceProvidersTable).values({ ownerId: prefix, businessName: prefix, category: "test", city: "الرياض",
    whatsappNumber: "0500000000", galleryPhotos: [], coverageTags: [], customFeatureTags: [], photoCaptions: [], isActive: true,
    requiresContract: true, contractText: "شرط أول" }).returning();
  const booking = { providerId: provider, ownerId: prefix, clientName: "عميل اختبار", dateStr: "2031-06-01" };
  // Signed before wording was stored with the contract.
  [{ id: legacy }] = await db.insert(serviceAppointmentsTable).values({ ...booking, contractSigned: true }).returning();
  [{ id: fresh }] = await db.insert(serviceAppointmentsTable).values(booking).returning();
  [{ id: open }] = await db.insert(serviceAppointmentsTable).values(booking).returning();
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  if (session) await deleteSession(session);
  await db.delete(siteSettingsTable).where(or(
    inArray(siteSettingsTable.key, [legacy, fresh, open].map(id => `service_contract_snapshot:appointment:${id}`)),
    like(siteSettingsTable.key, `%:provider:${provider}`)));
  await db.delete(serviceProvidersTable).where(eq(serviceProvidersTable.id, provider));
  await pool.query("DELETE FROM owner_account_links WHERE owner_application_id = ANY($1)", [applications]);
  await pool.query("DELETE FROM owner_applications WHERE id = ANY($1) AND full_name = $2", [applications, prefix]);
  await pool.end();
});

it("shows saved wording and the activity policy, and keeps signed contracts as signed", async () => {
  assert.equal((await contract(open)).terms, "شرط أول");
  await save({ ...policy("سياسة أولى"), contractText: "شرط أول" });
  assert.equal((await request("POST", `/service-contract/${fresh}/sign`, { signatureDataUrl: "data:image/png;base64,AA==" })).status, 200);

  await save({ ...policy("سياسة ثانية"), contractText: "شرط ثان", contractTermsEnabled: true });
  assert.deepEqual(await contract(open), { terms: "شرط ثان", policy: "سياسة ثانية", signature: true });
  assert.equal((await contract(fresh)).terms, "شرط أول");
  assert.equal((await contract(fresh)).policy, "سياسة أولى");
  assert.equal((await contract(legacy)).terms, "شرط أول");
});

it("hides switched-off or empty terms without erasing them or touching signed contracts", async () => {
  await save({ contractTermsEnabled: false });
  assert.equal((await contract(open)).terms, null);
  assert.equal((await contract(fresh)).terms, "شرط أول");
  const [row] = (await request("GET", "/my/approved")).json;
  assert.deepEqual([row.contractText, row.contractTermsEnabled], ["شرط ثان", false]);
  await save({ contractTermsEnabled: true, contractText: "  " });
  assert.equal((await contract(open)).terms, null);
});
