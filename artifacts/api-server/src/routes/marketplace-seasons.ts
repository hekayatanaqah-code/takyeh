import { Router } from "express";
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import {
  db, globalSeasonsTable, chaletGlobalSeasonsTable, chaletSubmissionsTable, chaletsTable,
  serviceProviderSubmissionsTable, serviceProvidersTable, serviceSeasonsTable,
  chaletAvailabilityTable, ownerBookingsTable, serviceAppointmentsTable, serviceBlockedDatesTable,
  providerCatalogItemsTable, providerOffersTable,
  regionsCatalogTable, citiesCatalogTable, serviceRegionsCatalogTable, serviceCitiesCatalogTable,
} from "@workspace/db";
import {
  GetMarketplaceSeasonsResponse, SearchMarketplaceSeasonQueryParams, SearchMarketplaceSeasonResponse,
} from "@workspace/api-zod";
import { activeInventoryOwnerIds as activePropertyOwners, isPausedNow, isBufferBlocked } from "./chalets";
import { activeInventoryOwnerIds as activeServiceOwners } from "./providers";
import { currentCatalogDay, publicCatalogItem } from "../lib/provider-catalog";
import { loadServiceSeasons, serviceSeasonPrice } from "../lib/service-season-pricing";
import { matchesSeasonLocation, resolveSeasonLocation, uniqueSeasonLocations } from "../lib/season-locations";
import { getStrictSeasonPropertyQuotes } from "../lib/property-offer-pricing";
import { dateOverlapsBooking, isPreviewSeasonFixtureOwner, isSeasonDate, propertyDateBlocked, propertyPeriodConflicts, selectedSeasonDates, serviceDayAvailable } from "../lib/marketplace-season-rules";

const router = Router();

/** Only explicit registrations count. Never infer opt-in from a missing association. */
export async function marketplaceSeasonInventory(today = currentCatalogDay()) {
  const [seasons, propertyRegistrations, serviceRegistrations] = await Promise.all([
    db.select().from(globalSeasonsTable)
      .where(and(eq(globalSeasonsTable.isActive, true), gte(globalSeasonsTable.endDate, today)))
      .orderBy(globalSeasonsTable.startDate, globalSeasonsTable.id),
    db.select({ seasonId: chaletGlobalSeasonsTable.globalSeasonId, property: chaletsTable })
      .from(chaletGlobalSeasonsTable)
      .innerJoin(chaletsTable, eq(chaletsTable.submissionId, chaletGlobalSeasonsTable.submissionId))
      .innerJoin(chaletSubmissionsTable, eq(chaletSubmissionsTable.id, chaletsTable.submissionId))
      .where(and(eq(chaletGlobalSeasonsTable.enabled, true), eq(chaletSubmissionsTable.status, "approved"),
        eq(chaletsTable.isActive, true), isNull(chaletsTable.deletedAt))),
    db.select({ registration: serviceSeasonsTable, provider: serviceProvidersTable })
      .from(serviceSeasonsTable)
      .innerJoin(serviceProvidersTable, eq(serviceProvidersTable.id, serviceSeasonsTable.providerId))
      .innerJoin(serviceProviderSubmissionsTable, eq(serviceProviderSubmissionsTable.id, serviceProvidersTable.submissionId))
      .where(and(eq(serviceSeasonsTable.isActive, true), eq(serviceProvidersTable.isActive, true),
        eq(serviceProviderSubmissionsTable.status, "approved"))),
  ]);
  const [propertyOwners, serviceOwners] = await Promise.all([
    activePropertyOwners(propertyRegistrations.map(row => row.property.ownerId)),
    activeServiceOwners(serviceRegistrations.map(row => row.provider.ownerId)),
  ]);
  const [regions, cities, serviceRegions, serviceCities] = await Promise.all([
    db.select().from(regionsCatalogTable).where(eq(regionsCatalogTable.isActive, true)),
    db.select().from(citiesCatalogTable).where(eq(citiesCatalogTable.isActive, true)),
    db.select().from(serviceRegionsCatalogTable).where(eq(serviceRegionsCatalogTable.isActive, true)),
    db.select().from(serviceCitiesCatalogTable).where(eq(serviceCitiesCatalogTable.isActive, true)),
  ]);
  const properties = propertyRegistrations.filter(row => !!row.property.ownerId
    && !isPreviewSeasonFixtureOwner(row.property.ownerId)
    && propertyOwners.has(row.property.ownerId) && !isPausedNow(row.property, today))
    .map(row => ({ ...row, location: resolveSeasonLocation({ region: row.property.region, city: row.property.location }, regions, cities) }));
  const services = serviceRegistrations.filter(row => row.registration.globalSeasonId != null
    && !isPreviewSeasonFixtureOwner(row.provider.ownerId)
    && !!row.provider.ownerId && serviceOwners.has(row.provider.ownerId))
    .map(row => ({ ...row, location: resolveSeasonLocation({
      city: row.provider.city, regionId: row.provider.serviceRegionId, cityId: row.provider.serviceCityId,
    }, serviceRegions, serviceCities) }));
  const catalog = seasons.filter(season => isSeasonDate(season.startDate) && isSeasonDate(season.endDate)
    && season.startDate <= season.endDate).map(season => ({
      id: season.id, nameAr: season.nameAr, startDate: season.startDate, endDate: season.endDate, color: season.color,
      propertyCount: new Set(properties.filter(row => row.seasonId === season.id).map(row => row.property.id)).size,
      serviceCount: new Set(services.filter(row => row.registration.globalSeasonId === season.id).map(row => row.provider.id)).size,
      locations: uniqueSeasonLocations([
        ...properties.filter(row => row.seasonId === season.id).map(row => row.location),
        ...services.filter(row => row.registration.globalSeasonId === season.id).map(row => row.location),
      ]),
    })).filter(season => season.propertyCount + season.serviceCount > 0);
  return { catalog, properties, services };
}

router.get("/marketplace/seasons", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(GetMarketplaceSeasonsResponse.parse((await marketplaceSeasonInventory()).catalog));
  } catch (error) {
    req.log.error({ err: error }, "Unable to load public central seasons");
    res.status(500).json({ error: "تعذر تحميل المواسم والأعياد" });
  }
});

router.get("/marketplace/seasons/:seasonId/search", async (req, res) => {
  const id = Number(req.params.seasonId);
  const query = SearchMarketplaceSeasonQueryParams.safeParse(req.query);
  if (!Number.isSafeInteger(id) || id <= 0 || !query.success
    || typeof req.query.region !== "string" || !req.query.region.trim()
    || typeof req.query.city !== "string" || !req.query.city.trim()) {
    res.status(400).json({ error: "اختر المنطقة والمدينة والتواريخ والفترة بشكل صحيح" }); return;
  }
  try {
    const today = currentCatalogDay();
    const inventory = await marketplaceSeasonInventory(today);
    const season = inventory.catalog.find(row => row.id === id);
    if (!season) { res.status(404).json({ error: "هذا الموسم غير متاح حالياً للحجز المبكر" }); return; }
    const region = query.data.region.trim(), city = query.data.city.trim();
    if (!season.locations.some(location => matchesSeasonLocation(location, region, city))) {
      res.status(400).json({ error: "اختر منطقة ومدينة مترابطتين تتوفر بهما أماكن أو خدمات مفعّلة لهذا الموسم" }); return;
    }
    let dates: string[];
    try { dates = selectedSeasonDates(query.data.dates, season, today); }
    catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
    const period = query.data.period;
    const properties = inventory.properties.filter(row => row.seasonId === id && matchesSeasonLocation(row.location, region, city)).map(row => row.property);
    const services = inventory.services.filter(row => row.registration.globalSeasonId === id && matchesSeasonLocation(row.location, region, city));
    const propertyIds = properties.map(row => row.id);
    const submissionIds = properties.flatMap(row => row.submissionId == null ? [] : [row.submissionId]);
    const providerIds = services.map(row => row.provider.id);
    const [blocks, bookings, serviceBlocks, appointments, items, offers, providerSeasons] = await Promise.all([
      propertyIds.length ? db.select().from(chaletAvailabilityTable)
        .where(and(inArray(chaletAvailabilityTable.chaletId, propertyIds), inArray(chaletAvailabilityTable.dateStr, dates)))
        : Promise.resolve<Array<typeof chaletAvailabilityTable.$inferSelect>>([]),
      submissionIds.length ? db.select().from(ownerBookingsTable).where(and(inArray(ownerBookingsTable.submissionId, submissionIds),
        isNull(ownerBookingsTable.cancelledAt), lte(ownerBookingsTable.bookingDate, dates[dates.length - 1])))
        : Promise.resolve<Array<typeof ownerBookingsTable.$inferSelect>>([]),
      providerIds.length ? db.select().from(serviceBlockedDatesTable)
        .where(and(inArray(serviceBlockedDatesTable.providerId, providerIds), inArray(serviceBlockedDatesTable.dateStr, dates)))
        : Promise.resolve<Array<typeof serviceBlockedDatesTable.$inferSelect>>([]),
      providerIds.length ? db.select().from(serviceAppointmentsTable).where(and(inArray(serviceAppointmentsTable.providerId, providerIds),
        isNull(serviceAppointmentsTable.cancelledAt), lte(serviceAppointmentsTable.dateStr, dates[dates.length - 1])))
        : Promise.resolve<Array<typeof serviceAppointmentsTable.$inferSelect>>([]),
      providerIds.length ? db.select().from(providerCatalogItemsTable).where(and(inArray(providerCatalogItemsTable.providerId, providerIds),
        eq(providerCatalogItemsTable.isActive, true), isNull(providerCatalogItemsTable.deletedAt)))
        : Promise.resolve<Array<typeof providerCatalogItemsTable.$inferSelect>>([]),
      providerIds.length ? db.select().from(providerOffersTable)
        .where(and(inArray(providerOffersTable.providerId, providerIds), eq(providerOffersTable.isActive, true)))
        : Promise.resolve<Array<typeof providerOffersTable.$inferSelect>>([]),
      loadServiceSeasons(providerIds),
    ]);
    const availableProperties = properties.filter(property => {
      const ownedBookings = bookings.filter(booking => booking.submissionId === property.submissionId);
      return dates.every(day => {
        if (isPausedNow(property, day) || isBufferBlocked(property, ownedBookings, day, period)) return false;
        const block = blocks.find(row => row.chaletId === property.id && row.dateStr === day);
        if (propertyDateBlocked(block, period)) return false;
        return !ownedBookings.some(booking => dateOverlapsBooking(day, booking.bookingDate, booking.durationDays)
          && propertyPeriodConflicts(period, booking.period));
      });
    });
    const quotes = await getStrictSeasonPropertyQuotes(availableProperties, id, dates, period);
    const periodLabelAr = period === "evening" ? "مسائي" : period === "morning" ? "صباحي" : "يوم كامل";
    const results: Array<{
      id: number; kind: "property" | "service"; name: string; location: string; imageUrl: string | null;
      price: number | null; priceDescription: string; dayPrices: Array<{ date: string; price: number; basePrice: number }>;
      href: string; whatsappNumber: string;
    }> = availableProperties.flatMap(property => {
      const quote = quotes.get(property.id);
      if (!quote) return [];
      return [{
        id: property.id, kind: "property" as const, name: property.nameAr, location: property.location,
        imageUrl: property.photos[0] ?? null, price: quote.price, priceDescription: `سعر الموسم لفترة (${periodLabelAr}) للأيام المختارة، دون الإضافات أو التأمين`,
        dayPrices: quote.days.map(day => ({ date: day.date, price: day.price, basePrice: day.basePrice })),
        href: `/chalets/${property.id}?date=${dates[0]}&period=${period}&seasonId=${id}&dates=${encodeURIComponent(dates.join(","))}`,
        whatsappNumber: property.whatsappNumber,
      }];
    });
    for (const { registration, provider } of services) {
      if (!dates.every(day => serviceDayAvailable(day, provider.dailyCapacity,
        serviceBlocks.filter(row => row.providerId === provider.id).map(row => row.dateStr),
        appointments.filter(row => row.providerId === provider.id)))) continue;
      const seasons = providerSeasons.get(provider.id) ?? [];
      // Registrations without item prices keep their earlier whole-catalog multiplier.
      const multiplier = Number(registration.multiplier) > 0 ? Number(registration.multiplier) : 1;
      const providerItems = items.filter(item => item.providerId === provider.id);
      const providerDiscounts = offers.filter(offer => offer.providerId === provider.id);
      let best: { price: number; name: string; unit: string; days: Array<{ date: string; price: number; basePrice: number }> } | null = null;
      for (const item of providerItems) {
        const days = dates.map(date => {
          const season = serviceSeasonPrice(item, seasons, date);
          const basePrice = season.seasonName ? season.price : Math.round(Number(item.price) * multiplier * 100) / 100;
          return { date, basePrice, price: publicCatalogItem({ ...item, price: String(basePrice) }, providerDiscounts, date).finalPrice };
        });
        const price = Math.round(days.reduce((sum, day) => sum + day.price, 0) * 100) / 100;
        if (!best || price < best.price) best = { price, name: item.name, unit: item.pricingUnit, days };
      }
      const unitLabels: Record<string, string> = { per_request: "طلب", per_hour: "ساعة", per_day: "يوم", per_piece: "قطعة" };
      results.push({
        id: provider.id, kind: "service", name: provider.businessName, location: provider.city,
        imageUrl: provider.galleryPhotos[0] ?? provider.logoUrl ?? null, price: best?.price ?? null,
        priceDescription: best ? `تقدير لوحدة واحدة (${unitLabels[best.unit] ?? "وحدة"}) من «${best.name}» في كل يوم مختار، بسعر الموسم؛ يُؤكَّد مع المزوّد`
          : registration.priceLabel ? `${registration.priceLabel} — يُؤكَّد السعر مع المزوّد` : "يحدد المزوّد السعر عند تأكيد الطلب",
        dayPrices: best?.days ?? [], href: `/providers/${provider.id}?seasonId=${id}&dates=${encodeURIComponent(dates.join(","))}`,
        whatsappNumber: provider.whatsappNumber,
      });
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(SearchMarketplaceSeasonResponse.parse({ season, dates, period, results }));
  } catch (error) {
    req.log.error({ err: error }, "Unable to search public central season");
    res.status(500).json({ error: "تعذر التحقق من التوافر وتسعير الموسم. أعد المحاولة." });
  }
});

export default router;
