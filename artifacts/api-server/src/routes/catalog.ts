import { insertRecords } from "@workspace/db/mutations";
import { Router } from "express";
import { db } from "@workspace/db";
import { citiesCatalogTable, regionsCatalogTable, amenitiesCatalogTable, districtsCatalogTable, chaletCategoriesTable, serviceCategoriesTable, serviceSubcategoriesTable, expenseCategoriesTable, siteSettingsTable, serviceRegionsCatalogTable, serviceCitiesCatalogTable, serviceDistrictsCatalogTable } from "@workspace/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

const router = Router();

router.get("/service-regions", async (_req, res) => {
  const rows = await db.select().from(serviceRegionsCatalogTable)
    .where(eq(serviceRegionsCatalogTable.isActive, true))
    .orderBy(serviceRegionsCatalogTable.name);
  return res.json(rows);
});

router.get("/service-cities", async (req, res) => {
  const parsed = z.object({ regionId: z.coerce.number().int().positive().optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "معرّف المنطقة غير صحيح" });
  if (parsed.data.regionId !== undefined) {
    const [activeRegion] = await db
      .select({ id: serviceRegionsCatalogTable.id })
      .from(serviceRegionsCatalogTable)
      .where(and(
        eq(serviceRegionsCatalogTable.id, parsed.data.regionId),
        eq(serviceRegionsCatalogTable.isActive, true),
      ));
    if (!activeRegion) return res.json([]);
  }
  const conditions = [eq(serviceCitiesCatalogTable.isActive, true)];
  if (parsed.data.regionId !== undefined) conditions.push(eq(serviceCitiesCatalogTable.regionId, parsed.data.regionId));
  const rows = await db.select().from(serviceCitiesCatalogTable)
    .where(and(...conditions))
    .orderBy(serviceCitiesCatalogTable.name);
  return res.json(rows);
});

router.get("/service-districts", async (req, res) => {
  const parsed = z.object({ cityId: z.coerce.number().int().positive().optional() }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "معرّف المدينة غير صحيح" });
  if (parsed.data.cityId !== undefined) {
    const [activeCity] = await db
      .select({ id: serviceCitiesCatalogTable.id })
      .from(serviceCitiesCatalogTable)
      .innerJoin(
        serviceRegionsCatalogTable,
        eq(serviceCitiesCatalogTable.regionId, serviceRegionsCatalogTable.id),
      )
      .where(and(
        eq(serviceCitiesCatalogTable.id, parsed.data.cityId),
        eq(serviceCitiesCatalogTable.isActive, true),
        eq(serviceRegionsCatalogTable.isActive, true),
      ));
    if (!activeCity) return res.json([]);
  }
  const conditions = [eq(serviceDistrictsCatalogTable.isActive, true)];
  if (parsed.data.cityId !== undefined) conditions.push(eq(serviceDistrictsCatalogTable.cityId, parsed.data.cityId));
  const rows = await db.select().from(serviceDistrictsCatalogTable)
    .where(and(...conditions))
    .orderBy(serviceDistrictsCatalogTable.name);
  return res.json(rows);
});

router.get("/regions", async (_req, res) => {
  const rows = await db.select().from(regionsCatalogTable).orderBy(regionsCatalogTable.name);
  return res.json(rows.filter((r) => r.isActive));
});

router.get("/cities", async (_req, res) => {
  const rows = await db
    .select()
    .from(citiesCatalogTable)
    .orderBy(citiesCatalogTable.name);
  const regionId = _req.query.regionId ? Number(_req.query.regionId) : null;
  return res.json(rows.filter((r) => r.isActive && (!regionId || r.regionId === regionId)));
});

router.get("/districts", async (req, res) => {
  const cityId = req.query.cityId ? Number(req.query.cityId) : null;
  let rows = await db
    .select()
    .from(districtsCatalogTable)
    .orderBy(districtsCatalogTable.name);
  rows = rows.filter((r) => r.isActive);
  if (cityId) {
    rows = rows.filter((r) => r.cityId === cityId);
  }
  return res.json(rows);
});

/* ── Public write: auto-save cities typed by users ── */
router.post("/cities", async (req, res) => {
  const body = z.object({ name: z.string().min(1).trim() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "الاسم مطلوب" });
  const name = body.data.name.trim();
  const existing = await db.select().from(citiesCatalogTable)
    .where(sql`LOWER(${citiesCatalogTable.name}) = LOWER(${name})`);
  if (existing.length > 0) return res.json(existing[0]);
  const [city] = await insertRecords(db, citiesCatalogTable, { name });
  return res.status(201).json(city);
});

/* ── Public write: auto-save districts typed by users ── */
router.post("/districts", async (req, res) => {
  const body = z.object({ name: z.string().min(1).trim(), cityId: z.number().int().positive() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const { name, cityId } = body.data;
  const existing = await db.select().from(districtsCatalogTable)
    .where(and(sql`LOWER(${districtsCatalogTable.name}) = LOWER(${name})`, eq(districtsCatalogTable.cityId, cityId)));
  if (existing.length > 0) return res.json(existing[0]);
  const [district] = await insertRecords(db, districtsCatalogTable, { name, cityId });
  return res.status(201).json(district);
});

router.get("/amenities", async (_req, res) => {
  const rows = await db
    .select()
    .from(amenitiesCatalogTable)
    .orderBy(amenitiesCatalogTable.createdAt);
  return res.json(rows.filter((r) => r.isActive));
});

router.get("/categories", async (_req, res) => {
  const rows = await db
    .select()
    .from(chaletCategoriesTable)
    .orderBy(chaletCategoriesTable.createdAt);
  return res.json(rows.filter((r) => r.isActive));
});

router.get("/service-categories", async (_req, res) => {
  const rows = await db
    .select()
    .from(serviceCategoriesTable)
    .orderBy(serviceCategoriesTable.sortOrder, serviceCategoriesTable.createdAt);
  return res.json(rows.filter((r) => r.isActive));
});

/* Active choices only; disabled ones stay linked to their services but are not offered. */
router.get("/service-subcategories", async (_req, res) => {
  const [rows, categories] = await Promise.all([
    db.select().from(serviceSubcategoriesTable)
      .orderBy(serviceSubcategoriesTable.sortOrder, serviceSubcategoriesTable.id),
    db.select({ key: serviceCategoriesTable.key, isActive: serviceCategoriesTable.isActive }).from(serviceCategoriesTable),
  ]);
  const active = new Set(categories.filter(c => c.isActive).map(c => c.key));
  return res.json(rows.filter(r => r.isActive && active.has(r.categoryKey))
    .map(({ id, categoryKey, labelAr }) => ({ id, categoryKey, labelAr })));
});

router.get("/expense-categories", async (_req, res) => {
  const rows = await db
    .select()
    .from(expenseCategoriesTable)
    .orderBy(expenseCategoriesTable.sortOrder, expenseCategoriesTable.createdAt);
  return res.json(rows);
});

/* ── Public page content + contact settings ── */
router.get("/page-content", async (_req, res) => {
  // Administrative edits must not be hidden by browser or intermediary caches.
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  const PUBLIC_KEYS = [
    "about_page_content",
    "faq_page_content",
    "terms_page_content",
    "privacy_page_content",
    "platform_whatsapp",
    "whatsapp_message",
    "platform_email",
    "instagram_url",
    "twitter_url",
    "site_title",
    "site_display_name",
    "site_logo_url",
    "logo_size",
    "logo_position",
    "primary_color",
    "hero_title",
    "hero_subtitle",
    "home_seasons_badge",
    "home_seasons_title",
    "home_seasons_description",
    "hero_bg_url",
    "hero_line1",
    "hero_line2",
    "hero_word_color",
    "feature_1",
    "feature_2",
    "feature_3",
    "snapchat_url",
    "snapchat_show",
    "tiktok_url",
    "tiktok_show",
    "instagram_show",
    "twitter_show",
    "feat_section_title",
    "feat_section_desc",
    "feat_card1_title",
    "feat_card1_text",
    "feat_card1_icon",
    "feat_card2_title",
    "feat_card2_text",
    "feat_card2_icon",
    "feat_card3_title",
    "feat_card3_text",
    "feat_card3_icon",
    "footer_title",
    "footer_desc",
    "copyright_text",
    "legal_entity_name_ar",
    "legal_entity_name_en",
    "wa_message_template",
    "wa_review_template",
    "svc_btn_enabled",
    "svc_btn_label",
    "svc_btn_color",
  ];
  const rows = await db
    .select()
    .from(siteSettingsTable)
    .where(inArray(siteSettingsTable.key, PUBLIC_KEYS));
  const map: Record<string, string> = {};
  for (const row of rows) map[row.key] = row.value;
  return res.json(map);
});

export default router;
