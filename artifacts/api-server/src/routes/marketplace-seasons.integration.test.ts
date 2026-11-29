import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, it } from "node:test";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, chaletSubmissionsTable, chaletsTable, globalSeasonsTable, chaletGlobalSeasonsTable,
  serviceProviderSubmissionsTable, serviceProvidersTable, serviceSeasonsTable, ownerSubscriptionsTable,
  ownerBookingsTable, chaletAvailabilityTable, serviceAppointmentsTable, serviceBlockedDatesTable,
  chaletSeasonsTable, propertyOffersTable, providerCatalogItemsTable, providerOffersTable,
  regionsCatalogTable, citiesCatalogTable, serviceRegionsCatalogTable, serviceCitiesCatalogTable,
} from "@workspace/db";
import marketplaceRouter from "./marketplace-seasons";
import { quotePropertyPrice } from "../lib/property-offer-pricing";
import { logger } from "../lib/logger";

const ownerId = `marketplace-season-integration-${randomUUID()}`;
const inactiveOwnerId = `${ownerId}-expired`;
const previewFixtureOwner = `preview-season-test-${randomUUID()}`;
const locationNames = [0, 1, 2].map(i => ({ region: `منطقة اختبار ${i} ${ownerId}`, city: `مدينة اختبار ${i === 2 ? 2 : 0} ${ownerId}` }));
const locationRows: Array<{ propertyRegionId: number; propertyCityId: number; serviceRegionId: number; serviceCityId: number }> = [];
const propertyIds: number[] = [], submissionIds: number[] = [], providerIds: number[] = [], providerSubmissionIds: number[] = [], seasonIds: number[] = [];
let server: Server | undefined, base = "", centralId: number, propertyId: number, submissionId: number, providerId: number;
async function read(path: string): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}/api/marketplace/seasons${path}`);
  return { status: response.status, body: await response.json() };
}
function search(dates = "2090-01-03,2090-01-05", period = "full_day") {
  return read(`/${centralId}/search?dates=${encodeURIComponent(dates)}&period=${period}&region=${encodeURIComponent(locationNames[0].region.replace(/^منطقة\s+/, ""))}&city=${encodeURIComponent(locationNames[0].city)}`);
}
before(async () => {
  const host = new URL(process.env.DATABASE_URL!).hostname;
  assert.equal(process.env.NODE_ENV, "test", "Run development integration tests with NODE_ENV=test");
  assert.ok(!host.includes("render.com") && !host.startsWith("dpg-"), "Never seed the external production database");
  for (const name of locationNames) {
    const [propertyRegion] = await db.insert(regionsCatalogTable).values({ name: name.region }).returning();
    const [serviceRegion] = await db.insert(serviceRegionsCatalogTable).values({ name: name.region }).returning();
    const [propertyCity] = await db.insert(citiesCatalogTable).values({ name: name.city, regionId: propertyRegion.id }).returning();
    const [serviceCity] = await db.insert(serviceCitiesCatalogTable).values({ name: name.city, regionId: serviceRegion.id }).returning();
    locationRows.push({ propertyRegionId: propertyRegion.id, propertyCityId: propertyCity.id, serviceRegionId: serviceRegion.id, serviceCityId: serviceCity.id });
  }
  await db.insert(ownerSubscriptionsTable).values([ownerId, previewFixtureOwner].map(id => ({
    ownerId: id, status: "active", paymentStatus: "paid", expiresAt: new Date("2099-01-01"),
  })));
  for (const variant of ["approved", "pending", "inactive", "deleted", "expired-owner", "preview-fixture", "other-city"]) {
    const owner = variant === "expired-owner" ? inactiveOwnerId : variant === "preview-fixture" ? previewFixtureOwner : ownerId;
    const location = locationNames[variant === "approved" ? 0 : variant === "other-city" ? 1 : 2];
    const [submission] = await db.insert(chaletSubmissionsTable).values({
      ownerId: owner, nameAr: "عقار اختبار معزول", whatsappNumber: "0500000000", location: "بريدة",
      descriptionAr: "بيانات اختبار المعاينة", pricePerNight: "100",
      status: variant === "pending" ? "pending" : "approved",
    }).returning();
    submissionIds.push(submission.id);
    const [property] = await db.insert(chaletsTable).values({
      ownerId: owner, submissionId: submission.id, nameAr: "عقار اختبار معزول", whatsappNumber: "0500000000",
      region: location.region, location: location.city, descriptionAr: "بيانات اختبار المعاينة", pricePerNight: "100", priceFullDay: "100",
      priceMorning: "50", priceEvening: "75", slotMorning: true, slotEvening: true, slotFullDay: true,
      isActive: variant !== "inactive", deletedAt: variant === "deleted" ? new Date() : null,
    }).returning();
    propertyIds.push(property.id);
  }
  [propertyId] = propertyIds; [submissionId] = submissionIds;
  for (const variant of ["approved", "pending", "inactive", "expired-owner", "preview-fixture", "other-city"]) {
    const owner = variant === "expired-owner" ? inactiveOwnerId : variant === "preview-fixture" ? previewFixtureOwner : ownerId;
    const locationIndex = variant === "approved" ? 0 : variant === "other-city" ? 1 : 2;
    const location = locationNames[locationIndex], catalog = locationRows[locationIndex];
    const [submission] = await db.insert(serviceProviderSubmissionsTable).values({
      ownerId: owner, businessName: "نشاط اختبار معزول", category: "test", city: "بريدة",
      whatsappNumber: "0500000000", status: variant === "pending" ? "pending" : "approved",
    }).returning();
    providerSubmissionIds.push(submission.id);
    const [provider] = await db.insert(serviceProvidersTable).values({
      ownerId: owner, submissionId: submission.id, businessName: "نشاط اختبار معزول", category: "test",
      city: location.city, serviceRegionId: catalog.serviceRegionId, serviceCityId: catalog.serviceCityId,
      whatsappNumber: "0500000000", dailyCapacity: 2, isActive: variant !== "inactive",
    }).returning();
    providerIds.push(provider.id);
  }
  [providerId] = providerIds;
  for (const variant of ["eligible", "unregistered", "inactive", "past", "opted-out", "preview-only"]) {
    const [season] = await db.insert(globalSeasonsTable).values({
      nameAr: `موسم اختبار ${variant} ${ownerId}`, startDate: variant === "past" ? "2000-01-03" : "2090-01-03",
      endDate: variant === "past" ? "2000-01-07" : "2090-01-07", isActive: variant !== "inactive",
    }).returning();
    seasonIds.push(season.id);
  }
  [centralId] = seasonIds;
  await db.insert(chaletGlobalSeasonsTable).values(submissionIds.map(id => ({
    submissionId: id, globalSeasonId: centralId, enabled: true, priceFullDay: "250", priceMorning: "120", priceEvening: "180",
    dailyPrices: { "2090-01-05": { fullDay: 300 } },
  })));
  await db.insert(serviceSeasonsTable).values(providerIds.map(id => ({
    providerId: id, ownerId: id === providerIds[3] ? inactiveOwnerId : id === providerIds[4] ? previewFixtureOwner : ownerId, globalSeasonId: centralId,
    name: "نسخة قديمة للاسم", startDate: "2001-01-01", endDate: "2001-01-02", multiplier: "2.00", isActive: true,
  })));
  for (const id of [seasonIds[2], seasonIds[3], seasonIds[4]]) {
    await db.insert(chaletGlobalSeasonsTable).values({ submissionId, globalSeasonId: id, enabled: id !== seasonIds[4] });
    await db.insert(serviceSeasonsTable).values({ providerId, ownerId, globalSeasonId: id, name: "اختبار",
      startDate: "2090-01-03", endDate: "2090-01-07", isActive: id !== seasonIds[4] });
  }
  await db.insert(chaletGlobalSeasonsTable).values({
    submissionId: submissionIds[5], globalSeasonId: seasonIds[5], enabled: true,
  });
  await db.insert(serviceSeasonsTable).values({
    providerId: providerIds[4], ownerId: previewFixtureOwner, globalSeasonId: seasonIds[5],
    name: "Preview fixture must not publish", startDate: "2090-01-03", endDate: "2090-01-07", isActive: true,
  });
  await db.insert(serviceSeasonsTable).values({ providerId, ownerId, name: "موسم خاص لا يظهر للضيوف",
    startDate: "2090-01-03", endDate: "2090-01-07", multiplier: "9.00" });
  await db.insert(chaletSeasonsTable).values({ ownerId, submissionId, nameAr: "موسم عقار خاص", startDate: "2090-01-06",
    endDate: "2090-01-06", price: "800", priceFullDay: "800" });
  await db.insert(propertyOffersTable).values({ ownerId, submissionId, nameAr: "خصم اختبار", startDate: "2090-01-03",
    endDate: "2090-01-03", weekdays: [0, 1, 2, 3, 4, 5, 6], discountType: "percent", value: "10", enabled: true });
  await db.insert(providerCatalogItemsTable).values({ providerId, name: "خدمة اختبار", kind: "service", price: "100", pricingUnit: "per_day" });
  await db.insert(providerOffersTable).values({ providerId, name: "خصم اختبار", startDate: "2090-01-03",
    endDate: "2090-01-03", discountType: "fixed", value: "10" });
  const app = express();
  app.use((req, _res, next) => { req.log = logger; next(); });
  app.use("/api", marketplaceRouter);
  server = createServer(app);
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  await db.delete(ownerBookingsTable).where(eq(ownerBookingsTable.ownerId, ownerId));
  if (propertyIds.length) {
    await db.delete(chaletAvailabilityTable).where(inArray(chaletAvailabilityTable.chaletId, propertyIds));
    await db.delete(chaletsTable).where(inArray(chaletsTable.id, propertyIds));
  }
  if (submissionIds.length) {
    await db.delete(propertyOffersTable).where(inArray(propertyOffersTable.submissionId, submissionIds));
    await db.delete(chaletSeasonsTable).where(inArray(chaletSeasonsTable.submissionId, submissionIds));
    await db.delete(chaletGlobalSeasonsTable).where(inArray(chaletGlobalSeasonsTable.submissionId, submissionIds));
    await db.delete(chaletSubmissionsTable).where(inArray(chaletSubmissionsTable.id, submissionIds));
  }
  if (providerIds.length) {
    await db.delete(providerOffersTable).where(inArray(providerOffersTable.providerId, providerIds));
    await db.delete(providerCatalogItemsTable).where(inArray(providerCatalogItemsTable.providerId, providerIds));
    await db.delete(serviceAppointmentsTable).where(inArray(serviceAppointmentsTable.providerId, providerIds));
    await db.delete(serviceBlockedDatesTable).where(inArray(serviceBlockedDatesTable.providerId, providerIds));
    await db.delete(serviceSeasonsTable).where(inArray(serviceSeasonsTable.providerId, providerIds));
    await db.delete(serviceProvidersTable).where(inArray(serviceProvidersTable.id, providerIds));
  }
  if (providerSubmissionIds.length) await db.delete(serviceProviderSubmissionsTable).where(inArray(serviceProviderSubmissionsTable.id, providerSubmissionIds));
  if (seasonIds.length) await db.delete(globalSeasonsTable).where(inArray(globalSeasonsTable.id, seasonIds));
  await db.delete(ownerSubscriptionsTable).where(inArray(ownerSubscriptionsTable.ownerId, [ownerId, previewFixtureOwner]));
  if (locationRows.length) {
    await db.delete(citiesCatalogTable).where(inArray(citiesCatalogTable.id, locationRows.map(row => row.propertyCityId)));
    await db.delete(serviceCitiesCatalogTable).where(inArray(serviceCitiesCatalogTable.id, locationRows.map(row => row.serviceCityId)));
    await db.delete(regionsCatalogTable).where(inArray(regionsCatalogTable.id, locationRows.map(row => row.propertyRegionId)));
    await db.delete(serviceRegionsCatalogTable).where(inArray(serviceRegionsCatalogTable.id, locationRows.map(row => row.serviceRegionId)));
  }
  await pool.end();
});

it("catalog counts only active approved inventory with explicit active central registrations", async () => {
  const { status, body } = await read("");
  assert.equal(status, 200);
  assert.deepEqual(body.filter((row: any) => seasonIds.includes(row.id)).map((row: any) => ({
    id: row.id, properties: row.propertyCount, services: row.serviceCount,
  })), [{ id: centralId, properties: 2, services: 2 }]);
  const locations = body.find((row: any) => row.id === centralId).locations;
  assert.equal(locations.length, 2, "Inactive/pending/Preview inventory must not add location choices");
  assert.deepEqual(new Set(locations.map((row: any) => row.region)), new Set(locationNames.slice(0, 2).map(row => row.region.replace(/^منطقة\s+/, ""))));
});
it("a central season enabled only on Preview fixtures stays unavailable even with active subscriptions", async () => {
  const response = await read(`/${seasonIds[5]}/search?dates=2090-01-03&period=full_day&region=x&city=y`);
  assert.equal(response.status, 404);
  assert.ok(!(await read("")).body.some((season: any) => season.id === seasonIds[5]));
});
it("search prices every selected date using property season overrides, service multiplier and existing offers", async () => {
  const { status, body } = await search();
  assert.equal(status, 200);
  assert.equal(body.results.length, 2);
  assert.equal(body.results.find((row: any) => row.kind === "property").price, 525);
  assert.equal(body.results.find((row: any) => row.kind === "service").price, 390);
  assert.deepEqual(body.dates, ["2090-01-03", "2090-01-05"]);
  assert.ok(!body.results.some((row: any) => row.name.includes("خاص")));
});
it("requires a season-enabled region/city pair and never leaks a matching city from another region", async () => {
  for (const suffix of ["", "&region=x", "&region=x&city=y", `&region=${encodeURIComponent(locationNames[0].region.replace(/^منطقة\s+/, ""))}&city=${encodeURIComponent(locationNames[2].city)}`]) {
    assert.equal((await read(`/${centralId}/search?dates=2090-01-03&period=full_day${suffix}`)).status, 400);
  }
  const other = await read(`/${centralId}/search?dates=2090-01-03&period=full_day&region=${encodeURIComponent(locationNames[1].region.replace(/^منطقة\s+/, ""))}&city=${encodeURIComponent(locationNames[1].city)}`);
  assert.equal(other.status, 200);
  assert.deepEqual(other.body.results.map((row: any) => `${row.kind}:${row.id}`).sort(),
    [`property:${propertyIds[6]}`, `service:${providerIds[5]}`].sort());
});
it("private property pricing keeps its existing precedence without advertising private seasons", async () => {
  const { status, body } = await search("2090-01-06");
  assert.equal(status, 200);
  assert.equal(body.results.find((row: any) => row.kind === "property").price, (await quotePropertyPrice(submissionId, "2090-01-06", "full_day")).price);
});
it("actual multi-day property bookings exclude a result even with no availability mirror", async () => {
  const [booking] = await db.insert(ownerBookingsTable).values({ ownerId, submissionId, clientName: "اختبار",
    bookingDate: "2090-01-03", durationDays: 2, period: "full_day" }).returning();
  try {
    assert.ok(!(await search("2090-01-04,2090-01-05")).body.results.some((row: any) => row.kind === "property"));
    await db.update(ownerBookingsTable).set({ cancelledAt: new Date() }).where(eq(ownerBookingsTable.id, booking.id));
    assert.ok((await search("2090-01-04")).body.results.some((row: any) => row.kind === "property"));
  } finally { await db.delete(ownerBookingsTable).where(eq(ownerBookingsTable.id, booking.id)); }
});
it("property morning blocks do not incorrectly hide an otherwise available evening", async () => {
  const [block] = await db.insert(chaletAvailabilityTable).values({ chaletId: propertyId, ownerId, dateStr: "2090-01-05",
    periodMorning: true, periodFullDay: true, periodEvening: false }).returning();
  try {
    assert.ok(!(await search("2090-01-05")).body.results.some((row: any) => row.kind === "property"));
    assert.ok((await search("2090-01-05", "evening")).body.results.some((row: any) => row.kind === "property"));
  } finally { await db.delete(chaletAvailabilityTable).where(eq(chaletAvailabilityTable.id, block.id)); }
});
it("property cleaning buffers and scheduled pauses exclude otherwise free selected days", async () => {
  await db.update(chaletsTable).set({ bufferPolicyEnabled: true, bufferBlockSameDayEvening: true }).where(eq(chaletsTable.id, propertyId));
  const [booking] = await db.insert(ownerBookingsTable).values({ ownerId, submissionId, clientName: "اختبار",
    bookingDate: "2090-01-03", period: "morning" }).returning();
  try {
    assert.ok(!(await search("2090-01-03", "evening")).body.results.some((row: any) => row.kind === "property"));
    await db.update(chaletsTable).set({ pausedFrom: "2090-01-05", pausedUntil: "2090-01-05" }).where(eq(chaletsTable.id, propertyId));
    assert.ok(!(await search("2090-01-05")).body.results.some((row: any) => row.kind === "property"));
  } finally {
    await db.delete(ownerBookingsTable).where(eq(ownerBookingsTable.id, booking.id));
    await db.update(chaletsTable).set({ bufferPolicyEnabled: false, pausedFrom: null, pausedUntil: null }).where(eq(chaletsTable.id, propertyId));
  }
});
it("service capacity and manual closures are required on every selected date", async () => {
  const appointments = await db.insert(serviceAppointmentsTable).values([
    { providerId, ownerId, clientName: "اختبار", dateStr: "2090-01-02", duration: "3", durationUnit: "days" },
    { providerId, ownerId, clientName: "اختبار", dateStr: "2090-01-03" },
  ]).returning();
  try {
    assert.ok(!(await search()).body.results.some((row: any) => row.kind === "service"));
    assert.ok((await search("2090-01-05")).body.results.some((row: any) => row.kind === "service"));
  } finally { await db.delete(serviceAppointmentsTable).where(inArray(serviceAppointmentsTable.id, appointments.map(row => row.id))); }
  const [block] = await db.insert(serviceBlockedDatesTable).values({ providerId, ownerId, dateStr: "2090-01-05" }).returning();
  try { assert.ok(!(await search()).body.results.some((row: any) => row.kind === "service")); }
  finally { await db.delete(serviceBlockedDatesTable).where(eq(serviceBlockedDatesTable.id, block.id)); }
});
it("server rejects tampered dates and immediately hides the season when the final owners opt out", async () => {
  assert.equal((await search("2090-01-08")).status, 400);
  assert.equal((await search("2090-01-03,2090-01-03")).status, 400);
  assert.equal((await search("2000-01-03")).status, 400);
  await db.update(chaletGlobalSeasonsTable).set({ enabled: false }).where(eq(chaletGlobalSeasonsTable.globalSeasonId, centralId));
  await db.update(serviceSeasonsTable).set({ isActive: false }).where(eq(serviceSeasonsTable.globalSeasonId, centralId));
  assert.ok(!(await read("")).body.some((row: any) => row.id === centralId));
  assert.equal((await search()).status, 404);
});
