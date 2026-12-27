import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { after, before, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
import app from "../app";
import { createSession, deleteSession } from "../lib/auth";
import { getPublicCatalog } from "./provider-catalog";
import { db, pool, globalSeasonsTable, providerCatalogItemsTable, providerOffersTable, serviceProvidersTable, serviceSeasonsTable } from "@workspace/db";

const prefix = `qa-svcprice-${randomUUID()}`;
let server: Server, baseUrl = "", session = "", provider = 0, foreign = 0, definition = 0, season = 0, custom = 0;
let tent = 0, chairs = 0, foreignItem = 0, strangerSession = "";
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

async function request(method: string, path: string, body?: object, token = session) {
  const response = await fetch(`${baseUrl}/api/providers/my/approved${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json() as any };
}
const prices = async (day: string) => Object.fromEntries((await getPublicCatalog(provider, day))
  .map(item => [item.name, [item.price, item.finalPrice, item.seasonName]]));
const save = (items: object, path = `/${provider}/seasons/${season}/pricing`) => request("PUT", path, { items });

before(async () => {
  assert.ok(!new URL(process.env.DATABASE_URL!).hostname.startsWith("dpg-"), "Never run against production");
  session = await signIn(prefix, 0);
  strangerSession = await signIn(`${prefix}-foreign`, 1);
  for (const ownerId of [prefix, `${prefix}-foreign`]) {
    const [row] = await db.insert(serviceProvidersTable).values({ ownerId, businessName: prefix, category: "test", city: "الرياض",
      whatsappNumber: "0500000000", galleryPhotos: [], coverageTags: [], customFeatureTags: [], photoCaptions: [], isActive: true }).returning();
    if (ownerId === prefix) provider = row.id; else foreign = row.id;
  }
  const items = await db.insert(providerCatalogItemsTable).values([
    { providerId: provider, name: "خيمة", kind: "service", price: "100.00", pricingUnit: "per_day" },
    { providerId: provider, name: "كراسي", kind: "product", price: "50.00", pricingUnit: "per_piece" },
    { providerId: foreign, name: "غريب", kind: "service", price: "10.00", pricingUnit: "per_day" },
  ]).returning();
  [tent, chairs, foreignItem] = items.map(item => item.id);
  [{ id: definition }] = await db.insert(globalSeasonsTable).values({ nameAr: prefix, startDate: "2031-06-01", endDate: "2031-06-10", isActive: true }).returning();
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  season = (await request("POST", `/${provider}/seasons`, { globalSeasonId: definition })).json.id;
});

after(async () => {
  if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  for (const sid of [session, strangerSession]) if (sid) await deleteSession(sid);
  await pool.query("DELETE FROM owner_account_links WHERE owner_application_id = ANY($1)", [applications]);
  await pool.query("DELETE FROM owner_applications WHERE id = ANY($1) AND full_name = $2", [applications, prefix]);
  await db.delete(serviceProvidersTable).where(inArray(serviceProvidersTable.id, [provider, foreign]));
  await db.delete(globalSeasonsTable).where(eq(globalSeasonsTable.id, definition));
  await pool.end();
});

it("applies per-item prices only inside the season, then the best offer", async () => {
  assert.equal((await save({ [tent]: { type: "increase_percent", value: 50 }, [chairs]: { type: "price", value: 80 } })).status, 200);
  assert.deepEqual(await prices("2031-06-05"), { خيمة: [150, 150, prefix], كراسي: [80, 80, prefix] });
  assert.deepEqual(await prices("2031-06-11"), { خيمة: [100, 100, null], كراسي: [50, 50, null] });
  await db.insert(providerOffersTable).values({ providerId: provider, itemId: tent, name: "خصم", discountType: "percentage", value: "10", startDate: "2031-06-01", endDate: "2031-06-30" });
  assert.deepEqual((await prices("2031-06-05"))["خيمة"], [150, 135, prefix]);
});

it("lets the provider's own season win, and switching a season off restores prices", async () => {
  custom = (await request("POST", `/${provider}/seasons`, { name: "خاص", startDate: "2031-06-05", endDate: "2031-06-06", multiplier: "1.00" })).json.id;
  assert.equal((await save({ [tent]: { type: "decrease_amount", value: 25.5 } }, `/${provider}/seasons/${custom}/pricing`)).status, 200);
  assert.deepEqual((await prices("2031-06-05"))["خيمة"].slice(0, 1), [74.5]);
  assert.deepEqual((await prices("2031-06-05"))["كراسي"], [80, 80, prefix]);
  await request("PATCH", `/${provider}/seasons/${custom}`, { isActive: false });
  await request("PATCH", `/${provider}/seasons/${season}`, { isActive: false });
  assert.deepEqual((await prices("2031-06-05"))["كراسي"], [50, 50, null]);
  await request("PATCH", `/${provider}/seasons/${season}`, { isActive: true });
});

it("refuses other accounts, other items and impossible prices without changing anything", async () => {
  const stored = async () => (await db.select().from(serviceSeasonsTable).where(eq(serviceSeasonsTable.id, season)))[0].pricing;
  const before = await stored();
  const rule = { type: "price", value: 1 };
  assert.equal((await request("PUT", `/${provider}/seasons/${season}/pricing`, { items: { [tent]: rule } }, strangerSession)).status, 404);
  // Their own provider cannot be used to reach this season either.
  assert.equal((await request("PUT", `/${foreign}/seasons/${season}/pricing`, { items: {} }, strangerSession)).status, 404);
  assert.equal((await request("PUT", `/${provider}/seasons/${season}/pricing`, { items: {} }, "nobody")).status, 401);
  assert.equal((await save({ [foreignItem]: rule })).status, 422);
  for (const bad of [{ type: "price", value: 0 }, { type: "price", value: 1.234 }, { type: "decrease_percent", value: 100 }, { type: "decrease_amount", value: 100 }, { type: "other", value: 5 }]) {
    assert.equal((await save({ [tent]: bad })).status, 422, JSON.stringify(bad));
  }
  assert.deepEqual(await stored(), before);
  assert.equal((await save({})).status, 200);
  assert.equal(await stored(), null);
});
