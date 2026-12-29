import { cleanupDetachedMedia } from "../lib/detached-media";
import { supportRequestsQueryTable, supportMessagesQueryTable } from "@workspace/db/runtime-models";
import { deleteRecords, insertRecords, updateRecords, writeRecords } from "@workspace/db/mutations";
import { addSqlDays } from "@workspace/db/sql-expressions";
import { Router } from "express";
import { lockResource } from "@workspace/db/transaction-lock";
import { adminServiceCityRequestsRouter } from "./admin-service-city-requests";
import { arabicServiceCategoryName, serviceCategoryCreationSchema } from "../lib/service-category-names";
import { INVALID_SUBCATEGORY, isAllowedSubcategory } from "../lib/service-subcategories";
import photographyAdminRouter from "./photography-admin";
import partnerAccountsRouter from "./admin-partner-accounts";
import ownerServicesAdminRouter from "./owner-services-admin";
import { inventoryOwnerNames, inventoryOwnerProfiles } from "../lib/inventory-owner-names";
import {
  getServiceSubmissionCancellationPolicies,
  resolveCancellationPolicy,
  saveServiceProviderCancellationPolicy,
} from "../lib/cancellation-policy";
import { freezeSignedServiceContracts } from "../lib/service-contract-terms";
import multer from "multer";
import sharp from "sharp";
import { ObjectStorageService } from "#object-storage";
import broadcastRouter from "./broadcast";
import { db } from "@workspace/db";
import { deleteOwnerPermanently, OwnerDeletionError } from "../lib/delete-owner";
import { notifySubmissionDecision, type SubmissionNotice } from "../lib/submission-whatsapp";
import { inviteAdminStaff } from "../lib/staff-invitation";
import { normalizeStaffUsername, normalizeSaudiMobile } from "../lib/passwordRecovery";
import { ResendAdminStaffInvitationParams, ResendAdminStaffInvitationResponse } from "@workspace/api-zod";
import { effectiveSubmissionTemplates, submissionTemplateKeys, validSubmissionTemplateName } from "../lib/submission-template-settings";
import {
  chaletSubmissionsTable,
  chaletsTable,
  citiesCatalogTable,
  regionsCatalogTable,
  districtsCatalogTable,
  serviceRegionsCatalogTable,
  serviceCitiesCatalogTable,
  serviceDistrictsCatalogTable,
  amenitiesCatalogTable,
  externalServicesTable,
  chaletCategoriesTable,
  serviceCategoriesTable,
  serviceSubcategoriesTable,
  expenseCategoriesTable,
  siteSettingsTable,
  ownerNotificationsTable,
  serviceProviderSubmissionsTable,
  serviceProvidersTable,
  subscriptionPlansTable,
  adminStaffTable,
  adminSessionsTable,
  ownerBookingsTable,
  ownerStaffTable,
  ownerExpensesTable,
  customerNotesTable,
  ownerSubscriptionsTable,
  ownerFreeAccessGrantsTable,
  ownerAccountDiscountsTable,
  ownerBillingProfilesTable,
  subscriptionPromoCodesTable,
  subscriptionCheckoutIntentsTable,
  subscriptionAddonCheckoutIntentsTable,
  subscriptionRenewalInvoicesTable,
  subscriptionRenewalAttemptsTable,
  subscriptionGrantAuditTable,
  contactInquiriesTable,
  ownerTempSessionsTable,
  sectionGuidesTable,
  globalSeasonsTable,
  adminAuditLogsTable,
  type AdminPermKey,
  type AdminStaffPermissions,
} from "@workspace/db/schema";
import { eq, inArray, and, or, gt, lt, ne, sql, isNull } from "drizzle-orm";
import { isUniqueViolation } from "@workspace/db/database-errors";
import { sqlInsensitiveLike as ilike } from "@workspace/db/sql-expressions";
import { sqlOwnerId,sqlRegex,sqlArrayFallback,sqlRemainingDays,sqlBoolean,sqlText,sqlDistinct } from "@workspace/db/sql-expressions";
import { adminMonthlyRevenueSql,adminWeeklyBookingsSql,adminMonthlyBookingsSql } from "#admin-analytics-sql";
import { z } from "zod";
import { GetSuperAdminProfileResponse, UpdateSuperAdminProfileBody, UpdateSuperAdminProfileResponse } from "@workspace/api-zod";
import { createRecoveryRateLimiter, normalizeRecoveryEmail } from "../lib/passwordRecovery";
import type { Request, Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import { changeOwnerFinanceSection, financeSectionsForOwners, ownerFinanceSection, FinanceTrialUsedError, FINANCE_SECTION_KEY_PREFIX } from "../lib/finance-section";
import crypto from "crypto";
import { extractCoordsFromMapsUrl } from "../lib/extractMapCoords";
import { logger } from "../lib/logger";
import { activateOwnerTrial, getOrStartOwnerSubscription, latestOwnerFreeAccess, subscriptionOwnerKeys } from "../lib/subscription-access";
import { isArchivedSubscriptionPlan } from "../lib/subscription-defaults";
import { accountDiscountView, latestDiscountForDisplay, saudiCalendarDate } from "../lib/subscription-discounts";
import { REMINDER_PREVIEW_PREFIX, getReminderPreview, parseReminderPreview } from "../lib/subscription-reminder-preview";
import { isSupportClosed, preserveLegacySupportReply, supportMessagesSql, SupportTicketClosedError } from "../lib/support-conversation";

declare global {
  namespace Express {
    interface Request {
      isSuperAdmin?: boolean;
      adminStaff?: typeof adminStaffTable.$inferSelect;
    }
  }
}

const router = Router();

const adminReplyUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const adminReplyStorageSvc = new ObjectStorageService();

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isPausedNow(row: { pausedFrom?: string | null; pausedUntil?: string | null }, today = todayStr()) {
  if (!row.pausedFrom) return false;
  return row.pausedFrom <= today && (!row.pausedUntil || row.pausedUntil >= today);
}

function daysInclusive(from: string, to = todayStr()) {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1);
}

async function logLongPauseAlerts(chalets: Array<{ id: number; nameAr: string; pausedFrom?: string | null; pausedUntil?: string | null }>) {
  const today = todayStr();
  const overdue = chalets
    .filter((c) => isPausedNow(c, today) && c.pausedFrom && daysInclusive(c.pausedFrom, today) > 7)
    .map((c) => ({
      chaletId: c.id,
      chaletName: c.nameAr,
      pausedFrom: c.pausedFrom!,
      pausedUntil: c.pausedUntil ?? null,
      daysPaused: daysInclusive(c.pausedFrom!, today),
      loggedAt: new Date().toISOString(),
    }));

  if (overdue.length === 0) return;

  const key = "admin_pause_alert_log";
  const [existing] = await db.select().from(siteSettingsTable).where(eq(siteSettingsTable.key, key)).limit(1);
  let log: Array<(typeof overdue)[number] & { resolvedAt?: string | null }> = [];
  try {
    const parsed = existing?.value ? JSON.parse(existing.value) : [];
    log = Array.isArray(parsed) ? parsed : [];
  } catch {
    log = [];
  }

  for (const alert of overdue) {
    const alreadyLogged = log.some((entry) =>
      entry.chaletId === alert.chaletId &&
      entry.pausedFrom === alert.pausedFrom &&
      !entry.resolvedAt
    );
    if (!alreadyLogged) log.unshift(alert);
  }

  await writeRecords(db, siteSettingsTable, { key, value: JSON.stringify(log.slice(0, 100)), updatedAt: new Date() }, { conflict: { action: "update", ...{
      target: siteSettingsTable.key,
      set: { value: JSON.stringify(log.slice(0, 100)), updatedAt: new Date() },
    } } });
}

type PauseAlertGlobal = typeof globalThis & {
  __takyaPauseAlertTimer?: ReturnType<typeof setInterval>;
  __takyaPauseAlertTask?: Promise<void>;
  __takyaPauseAlertRunning?: boolean;
};

async function runLongPauseAlertCheck() {
  const rows = await db
    .select({
      id: chaletsTable.id,
      nameAr: chaletsTable.nameAr,
      pausedFrom: chaletsTable.pausedFrom,
      pausedUntil: chaletsTable.pausedUntil,
    })
    .from(chaletsTable);
  await logLongPauseAlerts(rows);
}

export function startLongPauseAlertCheck() {
  const g = globalThis as PauseAlertGlobal;
  const stop = async () => {
    if (g.__takyaPauseAlertTimer) clearInterval(g.__takyaPauseAlertTimer);
    g.__takyaPauseAlertTimer = undefined;
    await g.__takyaPauseAlertTask;
  };
  if (g.__takyaPauseAlertTimer) return stop;
  const run = () => {
    if (g.__takyaPauseAlertRunning) return;
    g.__takyaPauseAlertRunning = true;
    g.__takyaPauseAlertTask = runLongPauseAlertCheck()
      .catch(() => {})
      .finally(() => {
        g.__takyaPauseAlertRunning = false;
        g.__takyaPauseAlertTask = undefined;
      });
  };
  run();
  g.__takyaPauseAlertTimer = setInterval(run, 60 * 60 * 1000);
  return stop;
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
    return;
  }
  const adminId = process.env.ADMIN_USER_ID;
  if (!adminId || req.user.id !== adminId) {
    res.status(403).json({ error: "غير مصرح لك بالدخول" });
    return;
  }
  next();
}

/* ── requireSuperAdmin — allows OIDC admin OR DB-based super admin ── */
export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  /* Already verified by requireAdminOrAdminStaff global middleware */
  if ((req as any).isSuperAdmin) return next();
  /* Legacy OIDC path (fallback) */
  const adminId = process.env.ADMIN_USER_ID;
  if (req.isAuthenticated() && adminId && req.user?.id === adminId) return next();
  res.status(403).json({ error: "المشرف العام فقط يملك هذه الصلاحية" });
}

export function requirePlatformSettingsAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.isSuperAdmin || req.adminStaff?.permissions?.platformSettings) return next();
  res.status(403).json({ error: "لا تملك صلاحية إعدادات المنصة" });
}

function requireGlobalFinancialsAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.isSuperAdmin || req.adminStaff?.permissions?.globalFinancials) return next();
  res.status(403).json({ error: "لا تملك صلاحية التقارير المالية العامة" });
}

function requireChaletApprovalsAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.isSuperAdmin || req.adminStaff?.permissions?.chaletApprovals) return next();
  res.status(403).json({ error: "لا تملك صلاحية مراجعة طلبات العقارات والخدمات" });
}

export function requireSupportDisputesAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.isSuperAdmin || req.adminStaff?.permissions?.supportDisputes) return next();
  res.status(403).json({ error: "لا تملك صلاحية الدعم والنزاعات" });
}

function requireServiceCatalogAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.isSuperAdmin || staffHasPermission(req.adminStaff?.permissions, "serviceCatalog")
    || (req.method === "GET" && ["userManagement", "chaletApprovals", "serviceListings"].some((key) =>
      staffHasPermission(req.adminStaff?.permissions, key as AdminPermKey)))) return next();
  res.status(403).json({ error: "لا تملك صلاحية فئات ومواقع الخدمات" });
}

function requirePublishedServicesAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.isSuperAdmin || staffHasPermission(req.adminStaff?.permissions, "serviceListings")
    || staffHasPermission(req.adminStaff?.permissions, "chaletApprovals")) return next();
  res.status(403).json({ error: "لا تملك صلاحية عرض قائمة الخدمات" });
}

export async function requireAdminOrAdminStaff(req: Request, res: Response, next: NextFunction) {
  /* ── 1. OIDC super admin (legacy / Replit-hosted) ── */
  const adminId = process.env.ADMIN_USER_ID;
  if (req.isAuthenticated() && adminId && req.user?.id === adminId) {
    req.isSuperAdmin = true;
    return next();
  }

  /* ── 2. DB-based admin staff (username/password portal) ── */
  const sid = req.cookies?.admin_staff_sid;
  if (sid) {
    const [session] = await db.select().from(adminSessionsTable)
      .where(and(eq(adminSessionsTable.sid, sid), gt(adminSessionsTable.expire, new Date())));
    if (session) {
      const [member] = await db.select().from(adminStaffTable)
        .where(eq(adminStaffTable.id, session.adminStaffId));
      if (member?.isActive) {
        req.adminStaff = member;
        /* If flagged as super admin in the DB, grant full privileges */
        if ((member as any).isSuperAdmin) req.isSuperAdmin = true;
        return next();
      }
    }
  }

  res.status(401).json({ error: "يجب تسجيل الدخول أولاً" });
}

/* ── Impersonation status — checks new owner_temp_session cookie ── */
router.get("/impersonation-status", async (req, res) => {
  const sessionToken = req.cookies?.owner_temp_session;
  if (!sessionToken) return res.json({ impersonating: false });

  const r = await db.execute<{
    owner_id: string; admin_label: string | null; expires_at: Date;
  }>(
    sql`SELECT owner_id, admin_label, expires_at FROM owner_temp_sessions
        WHERE token = ${sessionToken} AND expires_at > now() LIMIT 1`
  );
  const row = ((r as any).rows as Array<{ owner_id: string; admin_label: string | null; expires_at: Date }>)[0];
  if (!row) return res.json({ impersonating: false });

  const or = await db.execute<{ name_ar: string }>(
    sql`SELECT name_ar FROM chalet_submissions WHERE owner_id = ${row.owner_id}
        ORDER BY created_at ASC LIMIT 1`
  );
  const ownerRow = ((or as any).rows as Array<{ name_ar: string }>)[0];

  return res.json({
    impersonating: true,
    ownerId: row.owner_id,
    adminName: row.admin_label ?? "مشرف",
    ownerName: ownerRow?.name_ar ?? null,
  });
});

router.use(requireAdminOrAdminStaff);

const legacyAdminPermissions: Partial<Record<AdminPermKey, AdminPermKey>> = {
  serviceListings: "chaletApprovals",
  serviceCatalog: "platformSettings",
  financeSettings: "platformSettings",
};

function staffHasPermission(perms: AdminStaffPermissions | undefined, key: AdminPermKey) {
  if (perms?.[key] !== undefined) return perms[key] === true;
  const legacy = legacyAdminPermissions[key];
  return legacy ? perms?.[legacy] === true : false;
}

const adminRoutePermissions: Array<[RegExp, AdminPermKey]> = [
  [/^\/(?:submissions|chalets|pause-alerts)(?:\/|$)/, "chaletApprovals"],
  [/^\/(?:owners|applications|partner-accounts)(?:\/|$)/, "userManagement"],
  [/^\/(?:regions|cities|districts|amenities|categories)(?:\/|$)/, "platformSettings"],
  [/^\/(?:services)(?:\/|$)/, "serviceListings"],
  [/^\/(?:service-categories|service-subcategories|service-regions|service-cities|service-districts|service-city-requests)(?:\/|$)/, "serviceCatalog"],
  [/^\/(?:expense-categories|plans)(?:\/|$)/, "financeSettings"],
  [/^\/wa-subscribers(?:\/|$)/, "subscriberManagement"],
];
router.use((req, res, next) => {
  if (req.isSuperAdmin) return next();
  if (/^\/(?:demo-preview|impersonate)(?:\/|$)/.test(req.path)) {
    return res.status(403).json({ error: "المشرف العام فقط يملك هذه الصلاحية" });
  }
  // Other permitted tabs need catalog names for filters; catalog writes remain restricted.
  if (req.method === "GET" && /^\/(?:regions|cities|districts|amenities|categories|service-regions|service-cities|service-districts|service-categories)(?:\/|$)/.test(req.path)
    && (["userManagement", "chaletApprovals", "serviceListings", "platformSettings", "serviceCatalog"] as const)
      .some((key) => staffHasPermission(req.adminStaff?.permissions, key))) return next();
  const match = adminRoutePermissions.find(([pattern]) => pattern.test(req.path));
  if (match && !staffHasPermission(req.adminStaff?.permissions, match[1])) {
    return res.status(403).json({ error: "لا تملك صلاحية الوصول إلى هذا القسم" });
  }
  next();
});

type AdminAuditSnapshot = Record<string, unknown> | null;

const auditSafeSettingValueLimits: Record<string, number> = {
  site_display_name: 120,
  site_title: 200,
  logo_size: 10,
  hero_line1: 250,
  hero_line2: 250,
  hero_word_color: 20,
  hero_title: 250,
  hero_subtitle: 500,
  home_seasons_badge: 120,
  home_seasons_title: 250,
  home_seasons_description: 500,
  feature_1: 250,
  feature_2: 250,
  feature_3: 250,
  feat_card1_title: 150,
  feat_card1_text: 300,
  feat_card2_title: 150,
  feat_card2_text: 300,
  feat_card3_title: 150,
  feat_card3_text: 300,
  feat_section_title: 200,
  feat_section_desc: 300,
  primary_color: 20,
  svc_btn_color: 20,
  svc_btn_label: 100,
  copyright_text: 250,
  legal_entity_name_ar: 250,
  legal_entity_name_en: 250,
  footer_title: 120,
  footer_desc: 300,
};

function adminAuditOwnerId(req: Request): string | null {
  const segments = req.path.split("/").filter(Boolean);
  if (segments[0] === "partner-accounts" && segments[1] === "owner"
    && /^[1-9]\d*$/.test(segments[2] ?? "") && segments[3] === "password") return `owner_${segments[2]}`;
  if (segments[0] !== "owners") return null;
  const permanentDeletion = req.method === "DELETE" && segments.length === 2;
  const ownerAction = segments.length === 3 &&
    ["free-access", "discount", "subscription-grant", "soft-delete", "finance-section"].includes(segments[2]);
  if (!permanentDeletion && !ownerAction) return null;
  const ownerId = segments[1];
  return ownerId && /^[A-Za-z0-9_:-]{1,200}$/.test(ownerId) ? ownerId : null;
}

function requestedAuditSettingKeys(req: Request): string[] {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return [];
  return Object.keys(req.body)
    .filter((key) => /^[A-Za-z0-9_.:-]{1,100}$/.test(key))
    .slice(0, 100);
}

function safeAuditSettingValue(key: string, value: string): { value: string; truncated: boolean } | null {
  const maxLength = auditSafeSettingValueLimits[key];
  if (maxLength === undefined) return null;
  const bounded = value.slice(0, maxLength);
  // Public copy may still contain an accidentally pasted phone number or email.
  const redacted = bounded
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[محجوب]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "[محجوب]");
  return { value: redacted, truncated: value.length > maxLength };
}

/* These projections intentionally omit credentials, contact details, free-text
 * reasons, payment identifiers, and all other potentially sensitive fields. */
async function getAdminAuditSnapshot(
  req: Request,
  responseId?: unknown,
  settingsBaseline?: Map<string, string | null>,
): Promise<AdminAuditSnapshot> {
  const path = req.path;
  const segments = path.split("/").filter(Boolean);

  if (path === "/settings" && req.method === "PATCH") {
    const keys = requestedAuditSettingKeys(req);
    if (keys.length === 0) return { settings: [] };
    const rows = await db.select({ key: siteSettingsTable.key, value: siteSettingsTable.value })
      .from(siteSettingsTable).where(inArray(siteSettingsTable.key, keys));
    const values = new Map(rows.map((row) => [row.key, row.value]));
    return {
      settings: keys.map((key) => ({
        key,
        state: values.has(key) ? (values.get(key) ? "configured" : "empty") : "missing",
        ...(values.has(key) && values.get(key) !== undefined
          ? safeAuditSettingValue(key, values.get(key)!) ?? {}
          : {}),
        ...(settingsBaseline
          ? { changed: (settingsBaseline.has(key) ? settingsBaseline.get(key)! : null) !== (values.has(key) ? values.get(key)! : null) }
          : {}),
      })),
    };
  }

  if (segments[0] === "staff") {
    const staffId = segments[1] && /^\d+$/.test(segments[1]) ? Number(segments[1])
      : (typeof responseId === "number" || (typeof responseId === "string" && /^\d+$/.test(responseId)) ? Number(responseId) : null);
    if (staffId == null || !Number.isInteger(staffId)) return null;
    const [staff] = await db.select({
      id: adminStaffTable.id,
      username: adminStaffTable.username,
      permissions: adminStaffTable.permissions,
      isActive: adminStaffTable.isActive,
      isSuperAdmin: adminStaffTable.isSuperAdmin,
    }).from(adminStaffTable).where(eq(adminStaffTable.id, staffId)).limit(1);
    return staff ?? null;
  }

  if (path === "/change-password") {
    const staffId = req.adminStaff?.id;
    if (staffId == null) return null;
    const [staff] = await db.select({
      id: adminStaffTable.id,
      username: adminStaffTable.username,
      isActive: adminStaffTable.isActive,
    }).from(adminStaffTable).where(eq(adminStaffTable.id, staffId)).limit(1);
    return staff ?? null;
  }

  if (segments[0] === "owners" && segments.length === 3) {
    const ownerId = adminAuditOwnerId(req);
    if (!ownerId) return null;
    const ownerKeys = await subscriptionOwnerKeys(ownerId);
    if (segments[2] === "finance-section") return { ...await ownerFinanceSection(ownerId) };
    if (segments[2] === "free-access") {
      const rows = await db.select({
        id: ownerFreeAccessGrantsTable.id,
        ownerId: ownerFreeAccessGrantsTable.ownerId,
        actorId: ownerFreeAccessGrantsTable.actorId,
        expiresAt: ownerFreeAccessGrantsTable.expiresAt,
        startDate: ownerFreeAccessGrantsTable.startDate,
        endDate: ownerFreeAccessGrantsTable.endDate,
        createdAt: ownerFreeAccessGrantsTable.createdAt,
      }).from(ownerFreeAccessGrantsTable)
        .where(inArray(ownerFreeAccessGrantsTable.ownerId, ownerKeys))
        .orderBy(sql`${ownerFreeAccessGrantsTable.createdAt} DESC`, sql`${ownerFreeAccessGrantsTable.id} DESC`)
        .limit(1);
      const [subscription] = await db.select({
        plan: ownerSubscriptionsTable.plan,
        status: ownerSubscriptionsTable.status,
        expiresAt: ownerSubscriptionsTable.expiresAt,
        autoRenewEnabled: ownerSubscriptionsTable.autoRenewEnabled,
      }).from(ownerSubscriptionsTable).where(inArray(ownerSubscriptionsTable.ownerId, ownerKeys)).limit(1);
      return { latestGrant: rows[0] ?? null, subscription: subscription ?? null };
    }
    if (segments[2] === "discount") {
      const rows = await db.select({
        id: ownerAccountDiscountsTable.id,
        ownerId: ownerAccountDiscountsTable.ownerId,
        actorId: ownerAccountDiscountsTable.actorId,
        kind: ownerAccountDiscountsTable.kind,
        value: ownerAccountDiscountsTable.value,
        startDate: ownerAccountDiscountsTable.startDate,
        endDate: ownerAccountDiscountsTable.endDate,
        createdAt: ownerAccountDiscountsTable.createdAt,
      }).from(ownerAccountDiscountsTable)
        .where(inArray(ownerAccountDiscountsTable.ownerId, ownerKeys))
        .orderBy(sql`${ownerAccountDiscountsTable.createdAt} DESC`, sql`${ownerAccountDiscountsTable.id} DESC`)
        .limit(1);
      return { latestDiscount: rows[0] ?? null };
    }
    if (segments[2] === "subscription-grant") {
      const [subscription] = await db.select({
        ownerId: ownerSubscriptionsTable.ownerId,
        plan: ownerSubscriptionsTable.plan,
        status: ownerSubscriptionsTable.status,
        expiresAt: ownerSubscriptionsTable.expiresAt,
        billingCycleDays: ownerSubscriptionsTable.billingCycleDays,
        renewalPriceHalala: ownerSubscriptionsTable.renewalPriceHalala,
        autoRenewEnabled: ownerSubscriptionsTable.autoRenewEnabled,
        paymentStatus: ownerSubscriptionsTable.paymentStatus,
        termsSnapshot: ownerSubscriptionsTable.termsSnapshot,
      }).from(ownerSubscriptionsTable).where(inArray(ownerSubscriptionsTable.ownerId, ownerKeys)).limit(1);
      return subscription ?? null;
    }
  }

  if (segments[0] === "plans") {
    const planId = segments[1] && /^\d+$/.test(segments[1]) ? Number(segments[1])
      : (typeof responseId === "number" || (typeof responseId === "string" && /^\d+$/.test(responseId)) ? Number(responseId) : null);
    if (planId == null || !Number.isInteger(planId)) return null;
    const [plan] = await db.select({
      id: subscriptionPlansTable.id,
      slug: subscriptionPlansTable.slug,
      nameAr: subscriptionPlansTable.nameAr,
      price: subscriptionPlansTable.price,
      durationDays: subscriptionPlansTable.durationDays,
      trialDays: subscriptionPlansTable.trialDays,
      features: subscriptionPlansTable.features,
      scope: subscriptionPlansTable.scope,
      chaletLimit: subscriptionPlansTable.chaletLimit,
      serviceLimit: subscriptionPlansTable.serviceLimit,
      extraChaletPrice: subscriptionPlansTable.extraChaletPrice,
      extraServicePrice: subscriptionPlansTable.extraServicePrice,
      isActive: subscriptionPlansTable.isActive,
      sortOrder: subscriptionPlansTable.sortOrder,
    }).from(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, planId)).limit(1);
    return plan ?? null;
  }

  if (segments[0] === "global-seasons") {
    const seasonId = segments[1] && /^\d+$/.test(segments[1]) ? Number(segments[1])
      : (typeof responseId === "number" || (typeof responseId === "string" && /^\d+$/.test(responseId)) ? Number(responseId) : null);
    if (seasonId == null || !Number.isInteger(seasonId)) return null;
    const [season] = await db.select({
      id: globalSeasonsTable.id,
      nameAr: globalSeasonsTable.nameAr,
      startDate: globalSeasonsTable.startDate,
      endDate: globalSeasonsTable.endDate,
      color: globalSeasonsTable.color,
      isActive: globalSeasonsTable.isActive,
    }).from(globalSeasonsTable).where(eq(globalSeasonsTable.id, seasonId)).limit(1);
    return season ?? null;
  }

  return null;
}

/* Persist a write-ahead audit record before any state-changing admin action.
 * The record is finalized before the JSON response is sent. If finalization
 * fails, the durable "started" record remains for investigation, so a
 * successful business mutation can never disappear from the audit trail. */
router.use(async (req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method) || req.path === "/audit-log") {
    next();
    return;
  }

  try {
    const path = `${req.baseUrl}${req.path}`.split("?")[0].slice(0, 500);
    const segments = req.path.split("/").filter(Boolean);
    const entity = (segments[0] ?? "admin").slice(0, 100);
    const initialEntityId = segments.find((segment) => /^\d+$/.test(segment)) ?? null;
    const actorId = req.adminStaff?.id != null
      ? String(req.adminStaff.id)
      : req.user?.id != null ? String(req.user.id) : null;
    // Staff identity comes from the authenticated DB session, never the request body.
    // Refuse a staff mutation if it cannot be attributed to a named employee.
    const actorName = req.adminStaff
      ? req.adminStaff.name?.trim()
      : (req.user as { name?: string } | undefined)?.name?.trim()
        || [req.user?.firstName, req.user?.lastName].filter(Boolean).join(" ").trim()
        || "المشرف العام";
    if (!actorName) throw new Error("Authenticated admin staff member has no name");

    const targetOwnerId = adminAuditOwnerId(req);
    const action = req.method === "POST" && entity === "partner-accounts" && targetOwnerId
      ? "owner_emergency_password_reset"
      : `${req.method.toLowerCase()}_${entity}`.slice(0, 255);
    const [audit] = await insertRecords(db, adminAuditLogsTable, {
      actorId,
      actorName: String(actorName).slice(0, 255),
      action,
      method: req.method,
      path,
      entity,
      entityId: initialEntityId,
      targetOwnerId,
      metadata: { source: "admin-router", status: "started", action, targetOwnerId },
    }, { returning: { id: adminAuditLogsTable.id } });
    res.locals.adminAuditId = audit.id;

    let settingsBaseline: Map<string, string | null> | undefined;
    if (req.path === "/settings" && req.method === "PATCH") {
      const keys = requestedAuditSettingKeys(req);
      const rows = keys.length > 0
        ? await db.select({ key: siteSettingsTable.key, value: siteSettingsTable.value })
          .from(siteSettingsTable).where(inArray(siteSettingsTable.key, keys))
        : [];
      settingsBaseline = new Map(keys.map((key) => {
        const row = rows.find((entry) => entry.key === key);
        return [key, row ? row.value : null] as [string, string | null];
      }));
    }
    const beforeSnapshot = await getAdminAuditSnapshot(req);
    const initialMetadata = {
      source: "admin-router",
      status: "started",
      action,
      targetOwnerId,
      before: beforeSnapshot,
    };
    await db.update(adminAuditLogsTable)
      .set({ metadata: initialMetadata })
      .where(eq(adminAuditLogsTable.id, audit.id));

    const originalJson = res.json.bind(res);
    let finalized = false;
    res.json = ((body: unknown) => {
      if (finalized) return originalJson(body);
      finalized = true;
      const responseId = body && typeof body === "object" && "id" in body
        ? (body as { id?: unknown }).id
        : null;
      const pathId = req.params?.id;
      const finalEntityId = (Array.isArray(pathId) ? pathId[0] : pathId)
        ?? initialEntityId
        ?? (typeof responseId === "string" || typeof responseId === "number" ? responseId : null);
      const succeeded = res.statusCode >= 200 && res.statusCode < 300;

      void (async () => {
        const afterSnapshot = succeeded ? await getAdminAuditSnapshot(req, responseId, settingsBaseline) : null;
        await db.update(adminAuditLogsTable)
        .set({
          entityId: finalEntityId == null ? null : String(finalEntityId).slice(0, 100),
          metadata: {
            source: "admin-router",
            status: succeeded ? "completed" : "failed",
            statusCode: res.statusCode,
            action,
            targetOwnerId,
            before: beforeSnapshot,
            after: afterSnapshot,
            ...res.locals.adminAuditDetails,
          },
        })
        .where(eq(adminAuditLogsTable.id, audit.id));
      })()
        .then(() => originalJson(body))
        .catch((err: unknown) => {
          logger.error({ err, auditId: audit.id, method: req.method, path }, "Failed to finalize admin audit log");
          originalJson(body);
        });
      return res;
    }) as Response["json"];
    next();
  } catch (err) {
    logger.error({ err, method: req.method, path: req.path }, "Failed to initialize admin audit log");
    res.status(500).json({ error: "تعذّر بدء سجل النشاط؛ لم تُنفذ العملية" });
  }
});

/* ── Centrally managed chalet seasons ──────────────────────── */
const globalSeasonDateSchema = z.string().trim().regex(
  /^\d{4}-\d{2}-\d{2}$/,
  "يجب أن يكون التاريخ بصيغة ISO (YYYY-MM-DD)",
).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "التاريخ غير صحيح");
const globalSeasonColorSchema = z.string().trim().regex(
  /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
  "اللون يجب أن يكون بصيغة HEX",
);
const globalSeasonSchema = z.object({
  nameAr: z.string().trim().min(1, "اسم الموسم مطلوب"),
  startDate: globalSeasonDateSchema,
  endDate: globalSeasonDateSchema,
  color: globalSeasonColorSchema.default("#D97706"),
  isActive: z.boolean().default(true),
});

router.get("/global-seasons", requirePlatformSettingsAdmin, async (_req, res) => {
  const rows = await db.select().from(globalSeasonsTable).orderBy(globalSeasonsTable.startDate, globalSeasonsTable.id);
  return res.json(rows);
});

router.post("/global-seasons", requirePlatformSettingsAdmin, async (req, res) => {
  const parsed = globalSeasonSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات غير صحيحة", details: parsed.error.flatten() });
  if (parsed.data.endDate < parsed.data.startDate) {
    return res.status(400).json({ error: "تاريخ النهاية قبل البداية" });
  }

  const [row] = await insertRecords(db, globalSeasonsTable, parsed.data);
  return res.status(201).json(row);
});

router.put("/global-seasons/:id", requirePlatformSettingsAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف غير صحيح" });

  const parsed = globalSeasonSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات غير صحيحة", details: parsed.error.flatten() });

  const [current] = await db.select().from(globalSeasonsTable).where(eq(globalSeasonsTable.id, id)).limit(1);
  if (!current) return res.status(404).json({ error: "الموسم غير موجود" });
  const nextStartDate = parsed.data.startDate ?? current.startDate;
  const nextEndDate = parsed.data.endDate ?? current.endDate;
  if (nextEndDate < nextStartDate) {
    return res.status(400).json({ error: "تاريخ النهاية قبل البداية" });
  }

  const [row] = await updateRecords(db, globalSeasonsTable, parsed.data, eq(globalSeasonsTable.id, id));
  return res.json(row);
});

router.delete("/global-seasons/:id", requirePlatformSettingsAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف غير صحيح" });
  const deleted = await deleteRecords(db, globalSeasonsTable, eq(globalSeasonsTable.id, id), { id: globalSeasonsTable.id });
  if (deleted.length === 0) return res.status(404).json({ error: "الموسم غير موجود" });
  return res.json({ ok: true });
});

/* ── Access Check ─────────────────────────────────────────── */
// Mounted after the write-ahead audit middleware so each campaign is attributed
// to the authenticated superadmin before any recipient deliveries are queued.
router.use("/broadcast", requireSuperAdmin, broadcastRouter);
router.use("/photography", requireSuperAdmin, photographyAdminRouter);
router.use("/partner-accounts", partnerAccountsRouter);
router.use("/owner-services", requireSuperAdmin, ownerServicesAdminRouter);
router.use("/service-city-requests", adminServiceCityRequestsRouter);

router.get("/access-check", (req, res) => {
  if (req.isSuperAdmin) {
    return res.json({ ok: true, role: "superAdmin", permissions: {} });
  }
  return res.json({ ok: true, role: "adminStaff", permissions: req.adminStaff?.permissions ?? {} });
});

/* ── Admin Staff CRUD (super admin only) ──────────────────── */
const adminPermissionKeys = [
  "chaletApprovals", "globalFinancials", "userManagement", "platformSettings",
  "supportDisputes", "serviceListings", "serviceCatalog", "financeSettings", "subscriberManagement",
] as const;
const adminPermissionsSchema = z.record(z.enum(adminPermissionKeys), z.boolean());
const staffCreateSchema = z.object({
  name: z.string().trim().min(1, "الاسم الكامل مطلوب"),
  username: z.string().trim().min(3, "اسم المستخدم يجب أن يكون ٣ أحرف على الأقل").transform(normalizeStaffUsername),
  personalEmail: z.string().trim().email("البريد الإلكتروني غير صحيح").optional(),
  mobile: z.string().trim().regex(/^\+?[0-9٠-٩۰-۹\s-]{8,20}$/, "رقم الجوال غير صحيح").optional(),
  password: z.string().min(8, "كلمة المرور يجب أن تكون ٨ أحرف على الأقل").optional(),
  grantAccess: z.boolean().default(true),
  isActive: z.boolean().default(true),
  permissions: adminPermissionsSchema.default({}),
});
const staffCredentialsSchema = staffCreateSchema.pick({
  name: true, username: true, personalEmail: true, mobile: true, password: true,
}).partial().extend({
  personalEmail: z.union([z.string().trim().email(), z.literal("")]).optional(),
  mobile: z.union([z.string().trim().regex(/^\+?[0-9٠-٩۰-۹\s-]{8,20}$/), z.literal("")]).optional(),
});

const profilePasswordLimiter = createRecoveryRateLimiter();
router.get("/profile", requireSuperAdmin, async (req, res): Promise<void> => {
  if (!req.adminStaff?.isSuperAdmin) {
    res.status(409).json({ error: "هذا الحساب يستخدم تسجيل دخول خارجياً؛ تُدار بياناته لدى مزود تسجيل الدخول." }); return;
  }
  res.set("Cache-Control", "no-store");
  res.json(GetSuperAdminProfileResponse.parse({
    username: req.adminStaff.username,
    email: req.adminStaff.personalEmail ?? "",
    mobile: req.adminStaff.mobile ?? "",
  }));
});

router.patch("/profile", requireSuperAdmin, async (req, res): Promise<void> => {
  const member = req.adminStaff;
  if (!member?.isSuperAdmin) {
    res.status(409).json({ error: "تُدار بيانات حساب تسجيل الدخول الخارجي لدى مزوده." }); return;
  }
  const parsed = UpdateSuperAdminProfileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "أدخل بريداً صحيحاً وجوالاً من ١٠ أرقام يبدأ بـ ٠٥ وكلمة المرور الحالية." }); return;
  }
  if (!profilePasswordLimiter.allow(req.ip ?? "unknown", String(member.id))) {
    res.status(429).json({ error: "محاولات كثيرة. يرجى المحاولة لاحقاً." }); return;
  }
  if (!await bcrypt.compare(parsed.data.currentPassword, member.passwordHash)) {
    res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة." }); return;
  }
  const email = normalizeRecoveryEmail(parsed.data.email);
  if (!email) { res.status(400).json({ error: "البريد الإلكتروني غير صحيح." }); return; }
  // Serialize profile email changes so concurrent admins cannot claim the same recovery address.
  const result = await db.transaction(async tx => {
    await lockResource(tx, "identity", "admin-profile-email");
    const [duplicate] = await tx.select({ id: adminStaffTable.id }).from(adminStaffTable)
      .where(and(sql`lower(${adminStaffTable.personalEmail}) = ${email}`, ne(adminStaffTable.id, member.id)));
    if (duplicate) return "duplicate";
    const updated = await updateRecords(tx, adminStaffTable, { personalEmail: email, mobile: parsed.data.mobile.replace(/[0-9]/g, digit => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]) }, and(eq(adminStaffTable.id, member.id), eq(adminStaffTable.isActive, true),
        eq(adminStaffTable.passwordHash, member.passwordHash), eq(adminStaffTable.isSuperAdmin, true)), { id: adminStaffTable.id });
    if (!updated.length) return "stale";
    // Existing reset links must not outlive a change to the recovery destination.
    await tx.execute(sql`UPDATE password_reset_tokens SET used = true
      WHERE target_type = 'admin_staff' AND target_id = ${String(member.id)} AND used = false`);
    return "saved";
  });
  if (result !== "saved") {
    res.status(409).json({ error: result === "duplicate" ? "البريد مرتبط بحساب إدارة آخر." : "تغيرت بيانات الجلسة؛ سجّل الدخول مجدداً." }); return;
  }
  res.json(UpdateSuperAdminProfileResponse.parse({ ok: true }));
});

router.get("/staff", requireSuperAdmin, async (_req, res) => {
  const rows = await db.select({
    id: adminStaffTable.id,
    name: adminStaffTable.name,
    username: adminStaffTable.username,
    personalEmail: adminStaffTable.personalEmail,
    mobile: adminStaffTable.mobile,
    permissions: adminStaffTable.permissions,
    isActive: adminStaffTable.isActive,
    isSuperAdmin: adminStaffTable.isSuperAdmin,
    createdAt: adminStaffTable.createdAt,
    invitationPending: sql<boolean>`${adminStaffTable.passwordHash} = ''`,
  }).from(adminStaffTable)
    .where(eq(adminStaffTable.isSuperAdmin, false))
    .orderBy(adminStaffTable.createdAt);
  return res.json(rows);
});

router.post("/staff", requireSuperAdmin, async (req, res) => {
  const parsed = staffCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صحيحة" });
  const { password: _ignoredPassword, grantAccess, ...fields } = parsed.data;
  const access = grantAccess && fields.isActive;
  const mobile = fields.mobile ? normalizeSaudiMobile(fields.mobile) : null;
  if (access && !mobile) return res.status(400).json({ error: "رقم جوال سعودي صحيح مطلوب لإرسال دعوة التفعيل" });
  const [existing] = await db.select({ id: adminStaffTable.id }).from(adminStaffTable).where(eq(adminStaffTable.username, fields.username));
  if (existing) return res.status(409).json({ error: "اسم المستخدم مستخدم بالفعل" });
  try {
    const [staff] = await insertRecords(db, adminStaffTable, { ...fields, mobile,
      isActive: access, passwordHash: "" }, { returning: { id: adminStaffTable.id, name: adminStaffTable.name, username: adminStaffTable.username, personalEmail: adminStaffTable.personalEmail, mobile: adminStaffTable.mobile, permissions: adminStaffTable.permissions, isActive: adminStaffTable.isActive, createdAt: adminStaffTable.createdAt } });
    const invitation = access ? await inviteAdminStaff(staff.id).catch(() => "failed" as const) : "not_requested";
    return res.status(201).json({ ...staff, invitationPending: true, invitation });
  } catch (error) {
    if (isUniqueViolation(error)) return res.status(409).json({ error: "اسم المستخدم مستخدم بالفعل" });
    throw error;
  }
});

router.post("/staff/:id/invitation", requireSuperAdmin, async (req, res) => {
  const params = ResendAdminStaffInvitationParams.safeParse(req.params);
  if (!params.success) return res.status(400).json({ error: "معرّف الموظف غير صحيح" });
  const invitation = await inviteAdminStaff(params.data.id);
  if (invitation === "not_pending") return res.status(409).json({ error: "الموظف غير موجود أو معطّل أو لا ينتظر التفعيل" });
  if (invitation === "cooldown") return res.status(429).json({ error: "انتظر دقيقة قبل إعادة إرسال الدعوة" });
  if (invitation !== "accepted") return res.status(503).json({ error: "حُفظ الموظف بانتظار التفعيل، لكن تعذّر إرسال دعوة واتساب" });
  return res.json(ResendAdminStaffInvitationResponse.parse({ invitation }));
});

router.put("/staff/:id/permissions", requireSuperAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "معرّف الموظف غير صحيح" });
  const parsed = adminPermissionsSchema.safeParse(req.body?.permissions);
  if (!parsed.success) return res.status(400).json({ error: "الصلاحيات غير صحيحة" });
  const [updated] = await updateRecords(db, adminStaffTable, { permissions: parsed.data }, and(eq(adminStaffTable.id, id), eq(adminStaffTable.isSuperAdmin, false)), { id: adminStaffTable.id });
  if (!updated) return res.status(404).json({ error: "الموظف غير موجود" });
  return res.json({ ok: true });
});

router.put("/staff/:id/credentials", requireSuperAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "معرّف الموظف غير صحيح" });
  const parsed = staffCredentialsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صحيحة" });
  const { password, ...fields } = parsed.data;
  const [existingStaff] = await db.select({ passwordHash: adminStaffTable.passwordHash }).from(adminStaffTable)
    .where(and(eq(adminStaffTable.id, id), eq(adminStaffTable.isSuperAdmin, false)));
  if (password && existingStaff && !existingStaff.passwordHash) {
    return res.status(409).json({ error: "الموظف بانتظار التفعيل؛ يعيّن كلمة مروره بنفسه عبر رابط الدعوة" });
  }
  if (fields.mobile) {
    const mobile = normalizeSaudiMobile(fields.mobile);
    if (!mobile) return res.status(400).json({ error: "رقم الجوال السعودي غير صحيح" });
    fields.mobile = mobile;
  }
  const updates: Partial<typeof adminStaffTable.$inferInsert> = {
    ...fields,
    ...(fields.personalEmail !== undefined ? { personalEmail: fields.personalEmail || null } : {}),
    ...(fields.mobile !== undefined ? { mobile: fields.mobile || null } : {}),
  };
  if (password) updates.passwordHash = await bcrypt.hash(password, 10);
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: "لا توجد بيانات للتحديث" });
  try {
    const [updated] = await updateRecords(db, adminStaffTable, updates, and(eq(adminStaffTable.id, id), eq(adminStaffTable.isSuperAdmin, false)), { id: adminStaffTable.id });
    if (!updated) return res.status(404).json({ error: "الموظف غير موجود" });
    return res.json({ ok: true });
  } catch (error) {
    if (isUniqueViolation(error)) return res.status(409).json({ error: "اسم المستخدم مستخدم بالفعل" });
    throw error;
  }
});

router.put("/staff/:id/status", requireSuperAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { isActive } = req.body ?? {};
  if (!Number.isInteger(id) || id < 1 || typeof isActive !== "boolean") return res.status(400).json({ error: "حالة الحساب غير صحيحة" });
  const [updated] = await updateRecords(db, adminStaffTable, { isActive }, and(eq(adminStaffTable.id, id), eq(adminStaffTable.isSuperAdmin, false)), { id: adminStaffTable.id });
  if (!updated) return res.status(404).json({ error: "الموظف غير موجود" });
  if (!isActive) await db.delete(adminSessionsTable).where(eq(adminSessionsTable.adminStaffId, id));
  const invitation = isActive ? await inviteAdminStaff(id).catch(() => "failed" as const) : undefined;
  return res.json({ ok: true, invitation });
});

router.delete("/staff/:id", requireSuperAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "معرّف الموظف غير صحيح" });
  const [deleted] = await deleteRecords(db, adminStaffTable, and(eq(adminStaffTable.id, id), eq(adminStaffTable.isSuperAdmin, false)), { id: adminStaffTable.id });
  if (!deleted) return res.status(404).json({ error: "الموظف غير موجود" });
  await db.execute(sql`DELETE FROM password_reset_tokens
    WHERE target_type IN ('admin_staff', 'admin_staff_invite') AND target_id = ${String(id)}`);
  return res.json({ ok: true });
});

/* ── Change own password (any logged-in admin/staff) ──────── */
router.put("/change-password", async (req, res) => {
  const sid = req.cookies?.admin_staff_sid;
  if (!sid) return res.status(401).json({ error: "جلسة غير موجودة" });

  const [session] = await db.select().from(adminSessionsTable)
    .where(and(eq(adminSessionsTable.sid, sid), gt(adminSessionsTable.expire, new Date())));
  if (!session) return res.status(401).json({ error: "انتهت الجلسة" });

  const [member] = await db.select().from(adminStaffTable)
    .where(eq(adminStaffTable.id, session.adminStaffId));
  if (!member) return res.status(404).json({ error: "الحساب غير موجود" });

  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "يرجى إدخال كلمة المرور الحالية والجديدة" });
  }
  if (String(newPassword).length < 8) {
    return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل" });
  }

  const valid = await bcrypt.compare(String(currentPassword), member.passwordHash);
  if (!valid) return res.status(400).json({ error: "كلمة المرور الحالية غير صحيحة" });

  const newHash = await bcrypt.hash(String(newPassword), 10);
  await db.update(adminStaffTable).set({ passwordHash: newHash }).where(eq(adminStaffTable.id, member.id));
  return res.json({ ok: true });
});

/* ── Submissions ─────────────────────────────────────────── */

router.get("/submissions", async (req, res) => {
  const status = req.query.status;
  if (status !== undefined && status !== "pending") {
    return res.status(400).json({ error: "حالة الطلب غير صحيحة" });
  }
  const [rows, ownerProfiles] = await Promise.all([
    db
      .select()
      .from(chaletSubmissionsTable)
      .where(status === "pending" ? eq(chaletSubmissionsTable.status, "pending") : undefined)
      .orderBy(chaletSubmissionsTable.createdAt),
    inventoryOwnerProfiles(),
  ]);
  return res.json(rows.reverse().map((row) => {
    const profile = row.ownerId ? ownerProfiles.get(row.ownerId) : undefined;
    return {
      ...row,
      ownerName: profile?.name ?? null,
      ownerPhone: profile?.phone ?? null,
      ownerEmail: profile?.email ?? null,
    };
  }));
});

router.patch("/submissions/:id/status", requireChaletApprovalsAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    status: z.enum(["pending", "approved", "rejected", "needs_revision"]),
    adminNote: z.string().trim().max(2000).optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  if (["rejected", "needs_revision"].includes(body.data.status) && !body.data.adminNote) {
    return res.status(400).json({ error: "يجب كتابة سبب الرفض أو الإرجاع للتعديل" });
  }
  const [initial] = await db.select().from(chaletSubmissionsTable)
    .where(eq(chaletSubmissionsTable.id, id)).limit(1);
  if (!initial) return res.status(404).json({ error: "الطلب غير موجود" });
  const subscription = initial.ownerId ? await getOrStartOwnerSubscription(initial.ownerId) : null;

  const updateData: Record<string, unknown> = {
    status: body.data.status,
    adminNote: body.data.adminNote ?? null,
  };
  let notice: SubmissionNotice | undefined;
  const result = await db.transaction(async (tx) => {
    if (subscription) {
      await lockResource(tx, 731205, subscription.ownerId);
    }
    const [submission] = await tx
      .select()
      .from(chaletSubmissionsTable)
      .where(eq(chaletSubmissionsTable.id, id))
      .for("update")
      .limit(1);
    if (!submission) return "missing";
    if (submission.status === "rejected") {
      return body.data.status === "rejected" ? "ok" : "closed";
    }
    if (body.data.status === "approved") {

      /* Extract real GPS coordinates from the owner's Google Maps link */
      const coords = submission.mapsUrl
        ? await extractCoordsFromMapsUrl(submission.mapsUrl)
        : null;
      const activated = submission.ownerId ? await activateOwnerTrial(submission.ownerId, tx) : null;
      updateData.trialEndsAt = activated?.plan === "trial" ? activated.expiresAt : null;

      const publishedValues = {
        submissionId: submission.id,
        ownerId: submission.ownerId,
        nameAr: submission.nameAr,
        descriptionAr: submission.descriptionAr,
        region: submission.region,
        location: submission.location,
        district: submission.district ?? undefined,
        category: submission.category ?? undefined,
        propertyType: submission.propertyType ?? undefined,
        sections: submission.sections ?? undefined,
        pricePerNight: String(submission.pricePerNight ?? 0),
        priceMorning: submission.priceMorning ?? undefined,
        priceEvening: submission.priceEvening ?? undefined,
        priceFullDay: submission.priceFullDay ?? undefined,
        slotMorning: submission.slotMorning ?? true,
        slotEvening: submission.slotEvening ?? true,
        slotFullDay: submission.slotFullDay ?? true,
        priceWeekday: submission.priceWeekday ?? undefined,
        priceWeekend: submission.priceWeekend ?? undefined,
        seasonalDisclaimer: submission.seasonalDisclaimer ?? true,
        maxGuests: submission.maxGuests ?? null,
        bedrooms: submission.bedrooms ?? null,
        morningCheckIn: submission.morningCheckIn ?? null,
        morningCheckOut: submission.morningCheckOut ?? null,
        eveningCheckIn: submission.eveningCheckIn ?? null,
        eveningCheckOut: submission.eveningCheckOut ?? null,
        fullDayCheckIn: submission.fullDayCheckIn ?? null,
        fullDayCheckOut: submission.fullDayCheckOut ?? null,
        dailyPrices: submission.dailyPrices ?? null,
        amenities: submission.amenities ?? [],
        photos: submission.photos ?? [],
        videoUrl: submission.videoUrl ?? null,
        logoUrl: submission.logoUrl ?? null,
        whatsappNumber: submission.whatsappNumber,
        mapsUrl: submission.mapsUrl ?? undefined,
        socialLink: submission.socialLink ?? null,
        termsAndConditions: submission.termsAndConditions ?? null,
        photoCaptions: submission.photoCaptions ?? [],
        isActive: true,
        isVerified: false,
        latitude: coords?.[0] ?? null,
        longitude: coords?.[1] ?? null,
      };
      const [existing] = await tx.select({ id: chaletsTable.id }).from(chaletsTable)
        .where(eq(chaletsTable.submissionId, submission.id)).limit(1);
      if (existing) {
        await tx.update(chaletsTable).set(publishedValues).where(eq(chaletsTable.id, existing.id));
      } else {
        await tx.insert(chaletsTable).values(publishedValues);
      }
    } else {
      // Any non-approved decision must also remove its mirror from public search.
      await tx.update(chaletsTable).set({ isActive: false })
        .where(eq(chaletsTable.submissionId, id));
    }

    await tx
    .update(chaletSubmissionsTable)
    .set(updateData)
    .where(eq(chaletSubmissionsTable.id, id));
    notice = {
      kind: "property", id, ownerId: submission.ownerId, activityName: submission.nameAr,
      phone: submission.whatsappNumber, previousStatus: submission.status,
      status: body.data.status, previousNote: submission.adminNote, adminNote: body.data.adminNote,
    };
    return "ok";
  });
  if (result === "missing") return res.status(404).json({ error: "الطلب غير موجود" });
  if (result === "closed") return res.status(409).json({ error: "الطلب مرفوض ومغلق نهائياً. يجب تقديم طلب جديد." });

  if (notice) await notifySubmissionDecision(notice, (details, message) => req.log.warn(details, message));
  return res.json({ ok: true });
});

router.delete("/submissions/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(chaletSubmissionsTable).where(eq(chaletSubmissionsTable.id, id));
  return res.json({ ok: true });
});

/* ── Approve a suggested category ───────────────────────────── */
router.post("/submissions/:id/approve-category", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ nameOverride: z.string().trim().min(1).optional(), emoji: z.string().optional().default("🏠") }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  const [sub] = await db.select().from(chaletSubmissionsTable).where(eq(chaletSubmissionsTable.id, id)).limit(1);
  if (!sub) return res.status(404).json({ error: "الطلب غير موجود" });

  const categoryName = (body.data.nameOverride || sub.suggestedCategoryName || "").trim();
  if (!categoryName) return res.status(400).json({ error: "اسم الفئة مطلوب" });

  /* Create the new category (or reuse if it already exists) */
  const existing = await db.select({ id: chaletCategoriesTable.id, nameAr: chaletCategoriesTable.nameAr })
    .from(chaletCategoriesTable)
    .where(sql`LOWER(${chaletCategoriesTable.nameAr}) = LOWER(${categoryName})`)
    .limit(1);
  if (existing.length === 0) {
    await db.insert(chaletCategoriesTable).values({ nameAr: categoryName, emoji: body.data.emoji });
  }

  /* Update the submission */
  await db.update(chaletSubmissionsTable)
    .set({ propertyType: categoryName, suggestedCategoryName: null, pendingCategoryApproval: false } as any)
    .where(eq(chaletSubmissionsTable.id, id));

  return res.json({ ok: true, categoryName });
});

/* ── Reassign a pending-category submission to an existing category ── */
router.post("/submissions/:id/reassign-category", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    categoryName: z.string().trim().min(1),
    ownerNote: z.string().trim().optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  const [sub] = await db.select().from(chaletSubmissionsTable).where(eq(chaletSubmissionsTable.id, id)).limit(1);
  if (!sub) return res.status(404).json({ error: "الطلب غير موجود" });

  const updateObj: Record<string, unknown> = {
    propertyType: body.data.categoryName,
    suggestedCategoryName: null,
    pendingCategoryApproval: false,
  };
  if (body.data.ownerNote) updateObj.adminNote = body.data.ownerNote;

  await db.update(chaletSubmissionsTable).set(updateObj as any).where(eq(chaletSubmissionsTable.id, id));

  return res.json({ ok: true });
});

/* ── Chalets Verification ────────────────────────────────── */

router.get("/review-chalets", requireSupportDisputesAdmin, async (_req, res) => {
  const rows = await db.select({
    id: chaletsTable.id,
    nameAr: chaletsTable.nameAr,
    photos: chaletsTable.photos,
  }).from(chaletsTable).orderBy(chaletsTable.id);
  return res.json(rows);
});

router.get("/chalets", async (req, res) => {
  const ownerNames = await inventoryOwnerNames();
  const linkedRows = await db
    .select({ chalet: chaletsTable, submissionOwnerId: chaletSubmissionsTable.ownerId })
    .from(chaletsTable)
    .leftJoin(chaletSubmissionsTable, eq(chaletsTable.submissionId, chaletSubmissionsTable.id))
    .orderBy(chaletsTable.id);
  const rows = linkedRows.map(({ chalet, submissionOwnerId }) => ({
    ...chalet,
    ownerName: ownerNames.get(chalet.ownerId || submissionOwnerId || "") ?? null,
  }));

  await logLongPauseAlerts(rows);

  if (req.query.includeStatus !== "true") {
    return res.json(rows);
  }

  const pending = await db
    .select()
    .from(chaletSubmissionsTable)
    .where(eq(chaletSubmissionsTable.status, "pending"))
    .orderBy(chaletSubmissionsTable.createdAt);

  const deleted = await db
    .select()
    .from(chaletSubmissionsTable)
    .where(and(eq(chaletSubmissionsTable.status, "rejected"), eq(chaletSubmissionsTable.adminNote, "تم الحذف من قبل المالك")))
    .orderBy(chaletSubmissionsTable.createdAt);

  const today = todayStr();
  const activeRows = rows.map((row) => {
    if (row.deletedAt) {
      return { ...row, adminStatus: "deleted" as const, isPausedNow: false, hiddenByOwner: false, pausedDays: 0, pauseAlert: false };
    }
    const paused = isPausedNow(row, today);
    const pausedDays = paused && row.pausedFrom ? daysInclusive(row.pausedFrom, today) : 0;
    const hiddenByOwner = row.isActive === false;
    return {
      ...row,
      adminStatus: (paused || hiddenByOwner ? "paused" : "active") as "paused" | "active",
      isPausedNow: paused,
      hiddenByOwner,
      pausedDays,
      pauseAlert: pausedDays > 7,
    };
  });

  const pendingRows = pending.map((row) => ({
    id: -row.id,
    ownerName: ownerNames.get(row.ownerId ?? "") ?? null,
    submissionId: row.id,
    nameAr: row.nameAr,
    location: row.location,
    region: row.region,
    propertyType: row.propertyType,
    pricePerNight: row.pricePerNight,
    priceMorning: row.priceMorning,
    priceEvening: row.priceEvening,
    priceFullDay: row.priceFullDay,
    priceWeekday: row.priceWeekday,
    priceWeekend: row.priceWeekend,
    dailyPrices: row.dailyPrices,
    district: row.district,
    category: row.category,
    whatsappNumber: row.whatsappNumber,
    createdAt: row.createdAt,
    isVerified: false,
    isActive: false,
    adminStatus: "pending",
    isPausedNow: false,
    pausedDays: 0,
    pauseAlert: false,
  }));

  const deletedRows = deleted.map((row) => ({
    id: -100000 - row.id,
    ownerName: ownerNames.get(row.ownerId ?? "") ?? null,
    submissionId: row.id,
    nameAr: row.nameAr,
    location: row.location,
    region: row.region,
    propertyType: row.propertyType,
    pricePerNight: row.pricePerNight,
    priceMorning: row.priceMorning,
    priceEvening: row.priceEvening,
    priceFullDay: row.priceFullDay,
    priceWeekday: row.priceWeekday,
    priceWeekend: row.priceWeekend,
    dailyPrices: row.dailyPrices,
    district: row.district,
    category: row.category,
    whatsappNumber: row.whatsappNumber,
    createdAt: row.createdAt,
    isVerified: false,
    isActive: false,
    adminStatus: "deleted",
    isPausedNow: false,
    pausedDays: 0,
    pauseAlert: false,
  }));

  return res.json([...activeRows, ...pendingRows.reverse(), ...deletedRows.reverse()]);
});

router.get("/pause-alerts", async (_req, res) => {
  await runLongPauseAlertCheck();
  const [existing] = await db.select().from(siteSettingsTable).where(eq(siteSettingsTable.key, "admin_pause_alert_log")).limit(1);
  try {
    return res.json(existing?.value ? JSON.parse(existing.value) : []);
  } catch {
    return res.json([]);
  }
});

router.patch("/chalets/:id/verify", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ isVerified: z.boolean() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  await db
    .update(chaletsTable)
    .set({ isVerified: body.data.isVerified })
    .where(eq(chaletsTable.id, id));

  return res.json({ ok: true });
});

router.patch("/chalets/:id/soft-delete", async (req, res) => {
  const id = Number(req.params.id);
  if (!id || id <= 0) return res.status(400).json({ error: "معرّف غير صحيح" });
  const body = z.object({ reason: z.string().trim().min(3, "سبب الحذف مطلوب (٣ أحرف على الأقل)") }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.errors[0].message });
  await db.update(chaletsTable)
    .set({ deletedAt: new Date(), deleteReason: body.data.reason, isActive: false })
    .where(eq(chaletsTable.id, id));
  return res.json({ ok: true });
});

/* ── Owners ──────────────────────────────────────────────── */

router.get("/owners", async (_req, res) => {
  const propertyRows = await db
    .select({
      submissionId: chaletSubmissionsTable.id,
      ownerId:       chaletSubmissionsTable.ownerId,
      whatsappNumber: chaletSubmissionsTable.whatsappNumber,
      nameAr:        chaletSubmissionsTable.nameAr,
      region:        chaletSubmissionsTable.region,
      location:      chaletSubmissionsTable.location,
      district:      chaletSubmissionsTable.district,
      category:      chaletSubmissionsTable.category,
      propertyType:  chaletSubmissionsTable.propertyType,
      createdAt:     chaletSubmissionsTable.createdAt,
    })
    .from(chaletSubmissionsTable)
    .where(eq(chaletSubmissionsTable.status, "approved"))
    .orderBy(chaletSubmissionsTable.createdAt);

  const serviceRows = await db
    .select({
      submissionId:  serviceProviderSubmissionsTable.id,
      ownerId:        serviceProviderSubmissionsTable.ownerId,
      whatsappNumber: serviceProviderSubmissionsTable.whatsappNumber,
      businessName:   serviceProviderSubmissionsTable.businessName,
      category:       serviceProviderSubmissionsTable.category,
      region:         serviceRegionsCatalogTable.name,
      city:           serviceProviderSubmissionsTable.city,
      createdAt:      serviceProviderSubmissionsTable.createdAt,
    })
    .from(serviceProviderSubmissionsTable)
    .leftJoin(
      serviceRegionsCatalogTable,
      eq(serviceProviderSubmissionsTable.serviceRegionId, serviceRegionsCatalogTable.id),
    )
    .where(eq(serviceProviderSubmissionsTable.status, "approved"))
    .orderBy(serviceProviderSubmissionsTable.createdAt);

  const publishedPropertyRows = await db
    .select({ id: chaletsTable.id, submissionId: chaletsTable.submissionId })
    .from(chaletsTable);
  const propertyIdBySubmission = new Map<number, number>();
  for (const row of publishedPropertyRows) {
    if (row.submissionId != null && !propertyIdBySubmission.has(row.submissionId)) {
      propertyIdBySubmission.set(row.submissionId, row.id);
    }
  }

  const publishedServiceRows = await db
    .select({ id: serviceProvidersTable.id, submissionId: serviceProvidersTable.submissionId })
    .from(serviceProvidersTable);
  const serviceIdBySubmission = new Map<number, number>();
  for (const row of publishedServiceRows) {
    if (row.submissionId != null && !serviceIdBySubmission.has(row.submissionId)) {
      serviceIdBySubmission.set(row.submissionId, row.id);
    }
  }

  const allServiceSubmissionRows = await db
    .select({
      id: serviceProviderSubmissionsTable.id,
      ownerId: serviceProviderSubmissionsTable.ownerId,
    })
    .from(serviceProviderSubmissionsTable)
    .orderBy(serviceProviderSubmissionsTable.createdAt);

  const appRows = await db.execute<{
    id: number; full_name: string; phone: string; email: string | null; created_at: string;
    user_id: string | null; deleted_at: string | null;
    has_activity: boolean;
  }>(
    sql`SELECT oa.id, oa.full_name, oa.phone, oa.email, oa.created_at, oa.deleted_at, oal.user_id,
               ${sqlBoolean(sql`(EXISTS (SELECT 1 FROM chalet_submissions cs
                 WHERE cs.owner_id IN (${sqlOwnerId(sql`oa.id`)},oal.user_id))
                 OR EXISTS (SELECT 1 FROM service_provider_submissions ss
                 WHERE ss.owner_id IN (${sqlOwnerId(sql`oa.id`)},oal.user_id)))`,"has_activity")} AS has_activity
        FROM owner_applications oa
        LEFT JOIN owner_account_links oal
          ON oal.owner_application_id = oa.id AND NOT ${sqlRegex(sql`oal.user_id`,"^owner_[0-9]+$")}
        ORDER BY oa.created_at ASC`
  );
  const ownerAliases = new Map<string, string>();
  const deletedOwnerIds = new Set<string>();
  const appByOwnerId = new Map<string, {
    id: number; email: string; fullName: string; phone: string; createdAt: string; hasActivity: boolean;
  }>();
  for (const a of (appRows as any).rows) {
    const legacyOwnerId = `owner_${a.id}`;
    const canonicalOwnerId = a.user_id || legacyOwnerId;
    ownerAliases.set(legacyOwnerId, canonicalOwnerId);
    ownerAliases.set(canonicalOwnerId, canonicalOwnerId);
    if (a.deleted_at) {
      deletedOwnerIds.add(canonicalOwnerId);
      continue;
    }
    const app = {
      id: a.id,
      email: a.email ?? "",
      fullName: a.full_name ?? "",
      phone: a.phone ?? "",
      createdAt: a.created_at ?? "",
      hasActivity: a.has_activity,
    };
    appByOwnerId.set(canonicalOwnerId, app);
  }

  const subData = await db.execute<{ owner_id: string; expires_at: string | null; status: string }>(
    sql`SELECT owner_id, expires_at, status FROM owner_subscriptions`
  );
  const subsByOwnerId = new Map<string, { expiresAt: string | null; subscriptionStatus: string }>();
  for (const s of (subData as any).rows) {
    const ownerId = ownerAliases.get(s.owner_id) ?? s.owner_id;
    subsByOwnerId.set(ownerId, { expiresAt: s.expires_at ?? null, subscriptionStatus: s.status ?? "" });
  }
  const grantRows = await db.select().from(ownerFreeAccessGrantsTable);
  const grantsByOwnerId = new Map<string, typeof grantRows[number]>();
  const grantsByCanonical = new Map<string, typeof grantRows>();
  for (const grant of grantRows) {
    const ownerId = ownerAliases.get(grant.ownerId) ?? grant.ownerId;
    grantsByCanonical.set(ownerId, [...(grantsByCanonical.get(ownerId) ?? []), grant]);
  }
  for (const [ownerId, grants] of grantsByCanonical) {
    const latest = latestOwnerFreeAccess(grants);
    if (latest) grantsByOwnerId.set(ownerId, latest);
  }
  const discountRows = await db.select().from(ownerAccountDiscountsTable);
  const discountsByCanonical = new Map<string, typeof discountRows>();
  for (const discount of discountRows) {
    const ownerId = ownerAliases.get(discount.ownerId) ?? discount.ownerId;
    discountsByCanonical.set(ownerId, [...(discountsByCanonical.get(ownerId) ?? []), discount]);
  }
  const discountsByOwnerId = new Map<string, typeof discountRows[number]>();
  for (const [ownerId, discounts] of discountsByCanonical) {
    const latest = latestDiscountForDisplay(discounts);
    if (latest) discountsByOwnerId.set(ownerId, latest);
  }

  const supportData = await db.execute<{ owner_id: string; message_count: string }>(
    sql`SELECT owner_id, ${sqlText(sql`COUNT(*)`)} AS message_count
        FROM owner_support_requests
        GROUP BY owner_id`
  );
  const supportCountByOwnerId = new Map<string, number>();
  for (const row of supportData.rows) {
    const ownerId = ownerAliases.get(row.owner_id) ?? row.owner_id;
    supportCountByOwnerId.set(
      ownerId,
      (supportCountByOwnerId.get(ownerId) ?? 0) + Number(row.message_count ?? 0),
    );
  }

  const financeSections = async (ownerIds: string[]) => {
    const groups = new Map<string, string[]>(ownerIds.map(ownerId => [ownerId, [ownerId]]));
    for (const [alias, canonical] of ownerAliases) if (alias !== canonical) groups.get(canonical)?.push(alias);
    return financeSectionsForOwners(groups);
  };

  type OwnerAsset = {
    name: string;
    category: string;
    region: string;
    location: string;
    district?: string;
    publicId?: number;
    submissionId?: number;
    createdAt: Date;
  };
  type OwnerAccumulator = {
    ownerId: string;
    properties: OwnerAsset[];
    services: OwnerAsset[];
    whatsappNumber: string;
    createdAt: string | null;
  };

  const owners = new Map<string, OwnerAccumulator>();
  const ensureOwner = (ownerId: string, phone = "", createdAt: string | null = null) => {
    const existing = owners.get(ownerId);
    if (existing) {
      if (!existing.whatsappNumber && phone) existing.whatsappNumber = phone;
      return existing;
    }
    const next: OwnerAccumulator = {
      ownerId,
      properties: [],
      services: [],
      whatsappNumber: phone,
      createdAt,
    };
    owners.set(ownerId, next);
    return next;
  };

  // Registered accounts are the base set, independent of inventory approval.
  // Keep canonical IDs so activity on a legacy alias cannot duplicate an owner.
  for (const [ownerId, account] of appByOwnerId) {
    ensureOwner(ownerId, account.phone, account.createdAt);
  }

  for (const row of propertyRows) {
    if (!row.ownerId) continue;
    const ownerId = ownerAliases.get(row.ownerId) ?? row.ownerId;
    if (deletedOwnerIds.has(ownerId)) continue;
    const owner = ensureOwner(ownerId, row.whatsappNumber, row.createdAt?.toISOString() ?? null);
    owner.properties.push({
      name: row.nameAr,
      category: row.category?.trim() || row.propertyType?.trim() || "غير مصنف",
      region: row.region ?? "",
      location: row.location,
      district: row.district ?? "",
      publicId: propertyIdBySubmission.get(row.submissionId),
      createdAt: row.createdAt,
    });
  }

  for (const row of serviceRows) {
    if (!row.ownerId) continue;
    const ownerId = ownerAliases.get(row.ownerId) ?? row.ownerId;
    if (deletedOwnerIds.has(ownerId)) continue;
    const owner = ensureOwner(ownerId, row.whatsappNumber, row.createdAt?.toISOString() ?? null);
    owner.services.push({
      name: row.businessName,
      category: row.category.trim() || "غير مصنف",
      region: row.region ?? "",
      location: row.city,
      publicId: serviceIdBySubmission.get(row.submissionId),
      submissionId: row.submissionId,
      createdAt: row.createdAt,
    });
  }

  const fallbackServiceSubmissionByOwner = new Map<string, number>();
  for (const row of allServiceSubmissionRows) {
    if (!row.ownerId) continue;
    const ownerId = ownerAliases.get(row.ownerId) ?? row.ownerId;
    if (deletedOwnerIds.has(ownerId)) continue;
    if (!fallbackServiceSubmissionByOwner.has(ownerId)) {
      fallbackServiceSubmissionByOwner.set(ownerId, row.id);
    }
  }

  const countCategories = (assets: OwnerAsset[]) => {
    const counts = new Map<string, number>();
    for (const asset of assets) counts.set(asset.category, (counts.get(asset.category) ?? 0) + 1);
    return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, "ar"));
  };

  const result = Array.from(owners.values()).map((owner) => {
    const app = appByOwnerId.get(owner.ownerId);
    const subscription = subsByOwnerId.get(owner.ownerId);
    const latestFreeAccess = grantsByOwnerId.get(owner.ownerId);
    const latestDiscount = discountsByOwnerId.get(owner.ownerId);
    const primaryProperty = owner.properties[0];
    const primaryService = owner.services[0];
    const propertyCount = owner.properties.length;
    const serviceCount = owner.services.length;
    const ownerKind = propertyCount > 0 && serviceCount > 0
      ? "both"
      : propertyCount > 0
        ? "property"
        : serviceCount > 0
          ? "service"
          : "none";
    return {
      ownerId: owner.ownerId,
      ownerName: app?.fullName || owner.ownerId,
      accountId: app?.id ?? null,
      email: app?.email ?? "",
      ownerKind,
      isRegistered: !!app,
      hasActivity: app?.hasActivity ?? (propertyCount > 0 || serviceCount > 0),
      propertyCount,
      serviceCount,
      propertyCategories: countCategories(owner.properties),
      serviceCategories: countCategories(owner.services),
      propertyLocations: owner.properties.map(({ region, location, district }) => ({
        region,
        city: location,
        district: district ?? "",
      })),
      serviceLocations: owner.services.map(({ region, location }) => ({
        region,
        city: location,
        district: "",
      })),
      primaryProperty: primaryProperty?.name ?? "—",
      primaryService: primaryService?.name ?? "—",
      primaryPropertyId: primaryProperty?.publicId ?? null,
      primaryServiceId: primaryService?.publicId ?? null,
      primaryServiceSubmissionId: primaryService?.submissionId ?? fallbackServiceSubmissionByOwner.get(owner.ownerId) ?? null,
      messageCount: supportCountByOwnerId.get(owner.ownerId) ?? 0,
      hasMessages: (supportCountByOwnerId.get(owner.ownerId) ?? 0) > 0,
      whatsappNumber: app?.phone || owner.whatsappNumber,
      region: primaryProperty?.region || primaryService?.region || "",
      location: primaryProperty?.location || primaryService?.location || "",
      district: primaryProperty?.district || "",
      createdAt: app?.createdAt || owner.createdAt,
      expiresAt: subscription?.expiresAt ?? null,
      subscriptionStatus: subscription?.subscriptionStatus ?? "",
      freeAccess: latestFreeAccess ? {
        active: latestFreeAccess.startDate
          ? latestFreeAccess.startDate <= saudiCalendarDate() &&
            (!latestFreeAccess.endDate || latestFreeAccess.endDate >= saudiCalendarDate())
          : latestFreeAccess.expiresAt === null || latestFreeAccess.expiresAt > new Date(),
        expiresAt: latestFreeAccess.expiresAt,
        startDate: latestFreeAccess.startDate,
        endDate: latestFreeAccess.endDate,
        reason: latestFreeAccess.reason,
        createdAt: latestFreeAccess.createdAt,
      } : null,
      accountDiscount: accountDiscountView(latestDiscount),
    };
  }).sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  const sections = await financeSections(result.map(row => row.ownerId));
  return res.json(result.map(row => ({ ...row, financeSection: sections.get(row.ownerId) })));
});

async function permanentlyDeleteOwner(req: Request, res: Response) {
  const rawId = String(req.params.id);
  if (!rawId.trim() || rawId.length > 160) return res.status(400).json({ error: "معرّف غير صحيح" });
  const body = z.object({
    reason: z.string().trim().min(3, "سبب الحذف مطلوب (٣ أحرف على الأقل)"),
    permanentlyDelete: z.literal(true, { errorMap: () => ({ message: "يلزم تأكيد الحذف النهائي؛ حدّث الصفحة وأعد التأكيد" }) }),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.errors[0].message });
  try {
    return res.json(await deleteOwnerPermanently(rawId));
  } catch (error) {
    if (error instanceof OwnerDeletionError) return res.status(error.status).json({ error: error.message });
    logger.error({ err: error }, "Permanent owner deletion rolled back");
    return res.status(500).json({ error: "تعذّر إتمام الحذف؛ تم التراجع عن العملية بالكامل. أعد المحاولة أو راجع الدعم." });
  }
}
/* ── POST /admin/owners — Super Admin direct owner creation (bypasses WhatsApp OTP) ── */
const AdminCreateOwnerBody = z.object({
  fullName: z.string().trim().min(2, "الاسم الكامل مطلوب"),
  phone: z.string().trim().min(9, "رقم الجوال مطلوب"),
  email: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.union([z.literal(""), z.undefined(), z.null(), z.string().email("أدخل بريداً إلكترونياً صحيحاً")]),
  ).optional(),
  password: z.string().min(6, "كلمة المرور يجب أن تكون ٦ أحرف على الأقل"),
  businessType: z.enum(["chalet", "service", "both"]).default("both"),
  subscriptionStatus: z.enum(["active", "trial"]).default("active"),
  subscriptionDays: z.coerce.number().int().min(1).max(3650).default(365),
});

function normalizeAdminOwnerPhone(raw: string): string {
  const digits = raw
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\D/g, "");
  if (digits.startsWith("00966")) return `0${digits.slice(5)}`;
  if (digits.startsWith("966")) return `0${digits.slice(3)}`;
  if (/^5\d{8}$/.test(digits)) return `0${digits}`;
  return digits;
}

router.post("/owners", requireSuperAdmin, async (req, res) => {
  const parsed = AdminCreateOwnerBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "تحقّق من بيانات المالك" });
  }
  const { fullName, password, businessType, subscriptionStatus, subscriptionDays } = parsed.data;
  const phoneClean = normalizeAdminOwnerPhone(parsed.data.phone);
  if (!/^05\d{8}$/.test(phoneClean)) {
    return res.status(400).json({ error: "رقم الجوال يجب أن يكون ١٠ أرقام تبدأ بـ ٠٥" });
  }
  const emailLower = typeof parsed.data.email === "string" && parsed.data.email.trim()
    ? parsed.data.email.trim().toLowerCase()
    : null;

  try {
    const existingPhone = await db.execute(
      sql`SELECT id FROM owner_applications WHERE phone = ${phoneClean} AND deleted_at IS NULL LIMIT 1`
    );
    if (((existingPhone as any).rows as any[]).length > 0) {
      return res.status(409).json({ error: "رقم الجوال مسجّل مسبقاً لدى حساب مالك آخر" });
    }
    if (emailLower) {
      const existingEmail = await db.execute(
        sql`SELECT id FROM owner_applications WHERE LOWER(email) = LOWER(${emailLower}) AND deleted_at IS NULL LIMIT 1`
      );
      if (((existingEmail as any).rows as any[]).length > 0) {
        return res.status(409).json({ error: "هذا البريد الإلكتروني مسجّل مسبقاً لدى حساب مالك آخر" });
      }
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const createdResult = await db.execute<{ id: number }>(
      sql`INSERT INTO owner_applications
            (full_name, business_name, business_type, phone, email, password_hash, status,
             email_verified, email_verified_at, phone_verified, phone_verified_at)
          VALUES (
            ${fullName},
            ${fullName},
            ${businessType},
            ${phoneClean},
            ${emailLower},
            ${passwordHash},
            'approved',
            true,
            now(),
            true,
            now()
          )
          RETURNING id`
    );
    const appId = ((createdResult as any).rows as Array<{ id: number }>)[0]?.id;
    if (!appId) {
      return res.status(500).json({ error: "تعذّر إنشاء حساب المالك" });
    }
    const ownerId = `owner_${appId}`;

    if (subscriptionStatus === "active") {
      const plans = await db.select({
        slug: subscriptionPlansTable.slug,
        nameAr: subscriptionPlansTable.nameAr,
        features: subscriptionPlansTable.features,
        scope: subscriptionPlansTable.scope,
        chaletLimit: subscriptionPlansTable.chaletLimit,
        serviceLimit: subscriptionPlansTable.serviceLimit,
        isActive: subscriptionPlansTable.isActive,
      }).from(subscriptionPlansTable);
      const activePaidPlans = plans.filter(
        (p) => p.isActive && p.slug !== "trial" && !isArchivedSubscriptionPlan(p),
      );
      const chosenPlan = activePaidPlans.find((p) => p.scope !== "property") ?? activePaidPlans[0] ?? null;
      const planSlug = chosenPlan?.slug ?? "annual";
      const termsSnapshot = chosenPlan ? {
        nameAr: chosenPlan.nameAr,
        features: chosenPlan.features,
        scope: chosenPlan.scope === "property" ? "property" as const : "full" as const,
        chaletLimit: chosenPlan.chaletLimit,
        serviceLimit: chosenPlan.serviceLimit,
      } : null;
      const expiresAt = new Date(Date.now() + subscriptionDays * 86_400_000);
      await writeRecords(db, ownerSubscriptionsTable, {
        ownerId,
        plan: planSlug,
        status: "active",
        paymentStatus: "manual",
        termsSnapshot,
        expiresAt,
      }, {
        conflict: {
          action: "update",
          target: ownerSubscriptionsTable.ownerId,
          set: {
            plan: planSlug,
            status: "active",
            paymentStatus: "manual",
            termsSnapshot,
            expiresAt,
          },
        },
      });
    } else {
      await getOrStartOwnerSubscription(ownerId);
    }

    return res.status(201).json({
      ok: true,
      id: appId,
      ownerId,
      fullName,
      phone: phoneClean,
      email: emailLower,
      businessType,
      phoneVerified: true,
      emailVerified: true,
      subscriptionStatus,
      subscriptionDays: subscriptionStatus === "active" ? subscriptionDays : null,
    });
  } catch (err) {
    console.error("[POST /admin/owners]", err);
    return res.status(500).json({ error: "حدث خطأ أثناء إنشاء حساب المالك" });
  }
});

router.delete("/owners/:id", requireSuperAdmin, permanentlyDeleteOwner);
// Older open clients must explicitly confirm permanence, never silently escalate soft deletion.
router.patch("/owners/:id/soft-delete", requireSuperAdmin, permanentlyDeleteOwner);

/* ── Independent service-location catalogs ───────────────── */

router.get("/service-regions", requireServiceCatalogAdmin, async (_req, res) => {
  const rows = await db.select().from(serviceRegionsCatalogTable).orderBy(serviceRegionsCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/service-regions", requireServiceCatalogAdmin, async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "الاسم مطلوب" });
  const [region] = await insertRecords(db, serviceRegionsCatalogTable, { name: body.data.name });
  return res.status(201).json(region);
});

router.patch("/service-regions/:id", requireServiceCatalogAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ name: z.string().trim().min(1).optional(), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const [region] = await updateRecords(db, serviceRegionsCatalogTable, body.data, eq(serviceRegionsCatalogTable.id, id));
  if (!region) return res.status(404).json({ error: "المنطقة غير موجودة" });
  return res.json(region);
});

router.get("/service-cities", requireServiceCatalogAdmin, async (_req, res) => {
  const rows = await db.select().from(serviceCitiesCatalogTable)
    .orderBy(serviceCitiesCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/service-cities", requireServiceCatalogAdmin, async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1), regionId: z.number().int().positive() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const [parent] = await db.select({ id: serviceRegionsCatalogTable.id }).from(serviceRegionsCatalogTable)
    .where(eq(serviceRegionsCatalogTable.id, body.data.regionId));
  if (!parent) return res.status(400).json({ error: "المنطقة غير موجودة" });
  const [city] = await insertRecords(db, serviceCitiesCatalogTable, body.data);
  return res.status(201).json(city);
});

router.patch("/service-cities/:id", requireServiceCatalogAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    name: z.string().trim().min(1).optional(),
    regionId: z.number().int().positive().optional(),
    isActive: z.boolean().optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  if (body.data.regionId !== undefined) {
    const [parent] = await db.select({ id: serviceRegionsCatalogTable.id }).from(serviceRegionsCatalogTable)
      .where(eq(serviceRegionsCatalogTable.id, body.data.regionId));
    if (!parent) return res.status(400).json({ error: "المنطقة غير موجودة" });
  }
  const [city] = await updateRecords(db, serviceCitiesCatalogTable, body.data, eq(serviceCitiesCatalogTable.id, id));
  if (!city) return res.status(404).json({ error: "المدينة غير موجودة" });
  return res.json(city);
});

router.delete("/service-cities/:id", requireServiceCatalogAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const [city] = await deleteRecords(db, serviceCitiesCatalogTable, eq(serviceCitiesCatalogTable.id, id));
  if (!city) return res.status(404).json({ error: "المدينة غير موجودة" });
  return res.json({ ok: true });
});

router.get("/service-districts", requireServiceCatalogAdmin, async (_req, res) => {
  const rows = await db.select().from(serviceDistrictsCatalogTable)
    .orderBy(serviceDistrictsCatalogTable.cityId, serviceDistrictsCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/service-districts", requireServiceCatalogAdmin, async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1), cityId: z.number().int().positive() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const [parent] = await db.select({ id: serviceCitiesCatalogTable.id }).from(serviceCitiesCatalogTable)
    .where(eq(serviceCitiesCatalogTable.id, body.data.cityId));
  if (!parent) return res.status(400).json({ error: "المدينة غير موجودة" });
  const [district] = await insertRecords(db, serviceDistrictsCatalogTable, body.data);
  return res.status(201).json(district);
});

router.patch("/service-districts/:id", requireServiceCatalogAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    name: z.string().trim().min(1).optional(),
    cityId: z.number().int().positive().optional(),
    isActive: z.boolean().optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  if (body.data.cityId !== undefined) {
    const [parent] = await db.select({ id: serviceCitiesCatalogTable.id }).from(serviceCitiesCatalogTable)
      .where(eq(serviceCitiesCatalogTable.id, body.data.cityId));
    if (!parent) return res.status(400).json({ error: "المدينة غير موجودة" });
  }
  const [district] = await updateRecords(db, serviceDistrictsCatalogTable, body.data, eq(serviceDistrictsCatalogTable.id, id));
  if (!district) return res.status(404).json({ error: "الحي غير موجود" });
  return res.json(district);
});

router.delete("/service-districts/:id", requireServiceCatalogAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const [district] = await deleteRecords(db, serviceDistrictsCatalogTable, eq(serviceDistrictsCatalogTable.id, id));
  if (!district) return res.status(404).json({ error: "الحي غير موجود" });
  return res.json({ ok: true });
});

/* ── Regions & Cities ────────────────────────────────────── */

router.get("/regions", async (_req, res) => {
  const rows = await db.select().from(regionsCatalogTable).orderBy(regionsCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/regions", async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "الاسم مطلوب" });
  const [region] = await insertRecords(db, regionsCatalogTable, { name: body.data.name });
  return res.status(201).json(region);
});

router.patch("/regions/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ name: z.string().trim().min(1).optional(), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  await db.update(regionsCatalogTable).set(body.data).where(eq(regionsCatalogTable.id, id));
  return res.json({ ok: true });
});

router.get("/cities", async (_req, res) => {
  const rows = await db
    .select()
    .from(citiesCatalogTable)
    .orderBy(citiesCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/cities", async (req, res) => {
  const body = z.object({ name: z.string().min(1), regionId: z.number().int().positive() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "الاسم مطلوب" });

  const [city] = await insertRecords(db, citiesCatalogTable, { name: body.data.name, regionId: body.data.regionId });

  return res.status(201).json(city);
});

router.patch("/cities/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ name: z.string().min(1).optional(), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  await db
    .update(citiesCatalogTable)
    .set(body.data)
    .where(eq(citiesCatalogTable.id, id));

  return res.json({ ok: true });
});

router.delete("/cities/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(citiesCatalogTable).where(eq(citiesCatalogTable.id, id));
  return res.json({ ok: true });
});

/* ── Districts ───────────────────────────────────────────── */

router.get("/districts", async (_req, res) => {
  const rows = await db
    .select()
    .from(districtsCatalogTable)
    .orderBy(districtsCatalogTable.cityId, districtsCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/districts", async (req, res) => {
  const body = z.object({ name: z.string().min(1), cityId: z.number().int().positive() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  const [district] = await insertRecords(db, districtsCatalogTable, { name: body.data.name, cityId: body.data.cityId });

  return res.status(201).json(district);
});

router.delete("/districts/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(districtsCatalogTable).where(eq(districtsCatalogTable.id, id));
  return res.json({ ok: true });
});

/* ── Amenities ───────────────────────────────────────────── */

router.get("/amenities", async (_req, res) => {
  const rows = await db
    .select()
    .from(amenitiesCatalogTable)
    .orderBy(amenitiesCatalogTable.createdAt);
  return res.json(rows);
});

router.post("/amenities", async (req, res) => {
  const body = z.object({ key: z.string().min(1), labelAr: z.string().min(1) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  const [amenity] = await insertRecords(db, amenitiesCatalogTable, { key: body.data.key, labelAr: body.data.labelAr });

  return res.status(201).json(amenity);
});

router.patch("/amenities/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ labelAr: z.string().min(1).optional(), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  await db
    .update(amenitiesCatalogTable)
    .set(body.data)
    .where(eq(amenitiesCatalogTable.id, id));

  return res.json({ ok: true });
});

router.delete("/amenities/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(amenitiesCatalogTable).where(eq(amenitiesCatalogTable.id, id));
  return res.json({ ok: true });
});

/* ── External Services ───────────────────────── */

router.get("/services", async (_req, res) => {
  const rows = await db
    .select()
    .from(externalServicesTable)
    .where(eq(externalServicesTable.isActive, true))
    .orderBy(externalServicesTable.createdAt);
  return res.json(rows.reverse());
});

router.post("/services", async (req, res) => {
  const body = z.object({
    nameAr: z.string().min(1),
    category: z.enum(["bounce_houses", "ice_cream", "productive_families"]),
    descriptionAr: z.string().min(1),
    whatsappNumber: z.string().min(1),
    price: z.number().positive().optional(),
    priceNote: z.string().optional(),
    city: z.string().optional(),
    photos: z.array(z.string()).optional(),
  }).safeParse(req.body);

  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  const [svc] = await insertRecords(db, externalServicesTable, {
      ...body.data,
      price: body.data.price != null ? String(body.data.price) : null,
      photos: body.data.photos ?? [],
      trialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

  return res.status(201).json(svc);
});

router.patch("/services/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    nameAr: z.string().min(1).optional(),
    category: z.enum(["bounce_houses", "ice_cream", "productive_families"]).optional(),
    descriptionAr: z.string().min(1).optional(),
    whatsappNumber: z.string().min(1).optional(),
    price: z.number().positive().nullable().optional(),
    priceNote: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    isActive: z.boolean().optional(),
  }).safeParse(req.body);

  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });

  const updateData: Record<string, unknown> = { ...body.data };
  if ("price" in body.data && body.data.price != null) {
    updateData.price = String(body.data.price);
  }

  await db.update(externalServicesTable).set(updateData).where(eq(externalServicesTable.id, id));
  return res.json({ ok: true });
});

router.delete("/services/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(externalServicesTable).where(eq(externalServicesTable.id, id));
  return res.json({ ok: true });
});

/* ── Chalet Categories ───────────────────────── */

router.get("/categories", async (_req, res) => {
  const rows = await db.select().from(chaletCategoriesTable).orderBy(chaletCategoriesTable.createdAt);
  return res.json(rows);
});

router.post("/categories", async (req, res) => {
  const body = z.object({
    nameAr: z.string().min(1),
    emoji: z.string().optional().default("🏠"),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "الاسم مطلوب" });
  const [row] = await insertRecords(db, chaletCategoriesTable, { nameAr: body.data.nameAr, emoji: body.data.emoji });
  return res.status(201).json(row);
});

router.patch("/categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    nameAr: z.string().min(1).optional(),
    emoji: z.string().optional(),
    isActive: z.boolean().optional(),
    showSectionFilter: z.boolean().optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  await db.update(chaletCategoriesTable).set(body.data).where(eq(chaletCategoriesTable.id, id));
  return res.json({ ok: true });
});


/* ── Chalet Categories ───────────────────────────────────── */
router.delete("/categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(chaletCategoriesTable).where(eq(chaletCategoriesTable.id, id));
  return res.json({ ok: true });
});

/* ── Service Categories ──────────────────────── */

router.get("/service-categories", async (_req, res) => {
  const rows = await db
    .select()
    .from(serviceCategoriesTable)
    .orderBy(serviceCategoriesTable.sortOrder, serviceCategoriesTable.createdAt);
  return res.json(rows);
});

router.post("/service-categories", async (req, res) => {
  const body = serviceCategoryCreationSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "يرجى إدخال اسم الفئة بالعربية وبيانات صحيحة" });
  const [row] = await insertRecords(db, serviceCategoriesTable, body.data);
  return res.status(201).json(row);
});

router.patch("/service-categories/reorder", async (req, res) => {
  const body = z.array(z.object({ id: z.number().int(), sortOrder: z.number().int() })).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  await Promise.all(
    body.data.map(({ id, sortOrder }) =>
      db.update(serviceCategoriesTable).set({ sortOrder }).where(eq(serviceCategoriesTable.id, id))
    )
  );
  return res.json({ ok: true });
});

router.patch("/service-categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    labelAr: arabicServiceCategoryName.optional(),
    emoji: z.string().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "يرجى إدخال اسم الفئة بالعربية وبيانات صحيحة" });
  await db.update(serviceCategoriesTable).set(body.data).where(eq(serviceCategoriesTable.id, id));
  return res.json({ ok: true });
});

router.delete("/service-categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [cat] = await db
    .select({ key: serviceCategoriesTable.key })
    .from(serviceCategoriesTable)
    .where(eq(serviceCategoriesTable.id, id))
    .limit(1);
  if (cat) {
    const [child] = await db.select({ id: serviceSubcategoriesTable.id }).from(serviceSubcategoriesTable)
      .where(eq(serviceSubcategoriesTable.categoryKey, cat.key)).limit(1);
    if (child) return res.status(409).json({ error: "لهذه الفئة تصنيفات فرعية. عطّل الفئة بدلاً من حذفها" });
  }
  if (cat && cat.key !== "other") {
    await db
      .update(serviceProviderSubmissionsTable)
      .set({ category: "other" })
      .where(eq(serviceProviderSubmissionsTable.category, cat.key));
    await db
      .update(serviceProvidersTable)
      .set({ category: "other" })
      .where(eq(serviceProvidersTable.category, cat.key));
  }
  await db.delete(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, id));
  return res.json({ ok: true });
});

/* ── Service subcategories ───────────────────────────────────── */
const subcategoryId = z.number().int().positive().max(2147483647);

async function subcategoryLinks() {
  const [submissions, providers] = await Promise.all([
    db.select({
      id: serviceProviderSubmissionsTable.id, businessName: serviceProviderSubmissionsTable.businessName,
      category: serviceProviderSubmissionsTable.category, subcategoryId: serviceProviderSubmissionsTable.subcategoryId,
      status: serviceProviderSubmissionsTable.status,
    }).from(serviceProviderSubmissionsTable).orderBy(serviceProviderSubmissionsTable.id),
    db.select({
      id: serviceProvidersTable.id, submissionId: serviceProvidersTable.submissionId,
      subcategoryId: serviceProvidersTable.subcategoryId,
    }).from(serviceProvidersTable),
  ]);
  // One service is a registration plus its published mirror; count it once.
  const linked = new Map<number, Set<string>>();
  const add = (sub: number | null, service: string) => {
    if (sub != null) linked.set(sub, (linked.get(sub) ?? new Set()).add(service));
  };
  submissions.forEach(row => add(row.subcategoryId, `s${row.id}`));
  providers.forEach(row => add(row.subcategoryId, row.submissionId != null ? `s${row.submissionId}` : `p${row.id}`));
  return { submissions, linked };
}

router.get("/service-subcategories", async (_req, res) => {
  const [categories, subcategories, { submissions, linked }] = await Promise.all([
    db.select({ key: serviceCategoriesTable.key, labelAr: serviceCategoriesTable.labelAr, isActive: serviceCategoriesTable.isActive })
      .from(serviceCategoriesTable).orderBy(serviceCategoriesTable.sortOrder, serviceCategoriesTable.id),
    db.select().from(serviceSubcategoriesTable).orderBy(serviceSubcategoriesTable.sortOrder, serviceSubcategoriesTable.id),
    subcategoryLinks(),
  ]);
  return res.json({
    categories,
    subcategories: subcategories.map(row => ({ ...row, serviceCount: linked.get(row.id)?.size ?? 0 })),
    services: submissions,
  });
});

async function hasSameName(categoryKey: string, labelAr: string, except?: number) {
  const rows = await db.select({ id: serviceSubcategoriesTable.id, labelAr: serviceSubcategoriesTable.labelAr })
    .from(serviceSubcategoriesTable).where(eq(serviceSubcategoriesTable.categoryKey, categoryKey));
  return rows.some(row => row.id !== except && row.labelAr.trim() === labelAr);
}
const DUPLICATE_SUBCATEGORY = "يوجد تصنيف فرعي بهذا الاسم في الفئة نفسها";
const subcategoryName = arabicServiceCategoryName.pipe(z.string().max(100, "الاسم طويل جداً"));

router.post("/service-subcategories", async (req, res) => {
  const body = z.object({ categoryKey: z.string().min(1), labelAr: subcategoryName }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "اكتب اسم التصنيف بالعربية" });
  const [category] = await db.select({ key: serviceCategoriesTable.key }).from(serviceCategoriesTable)
    .where(eq(serviceCategoriesTable.key, body.data.categoryKey)).limit(1);
  if (!category) return res.status(404).json({ error: "الفئة الرئيسية غير موجودة" });
  if (await hasSameName(category.key, body.data.labelAr)) return res.status(409).json({ error: DUPLICATE_SUBCATEGORY });
  const siblings = await db.select({ sortOrder: serviceSubcategoriesTable.sortOrder }).from(serviceSubcategoriesTable)
    .where(eq(serviceSubcategoriesTable.categoryKey, category.key));
  const [row] = await insertRecords(db, serviceSubcategoriesTable, {
    ...body.data, sortOrder: Math.max(0, ...siblings.map(s => s.sortOrder)) + 1,
  });
  return res.status(201).json(row);
});

router.patch("/service-subcategories/reorder", async (req, res) => {
  const body = z.object({ ids: z.array(subcategoryId).min(1).max(500) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  await db.transaction(async tx => {
    for (const [index, id] of body.data.ids.entries()) {
      await tx.update(serviceSubcategoriesTable).set({ sortOrder: index + 1 }).where(eq(serviceSubcategoriesTable.id, id));
    }
  });
  return res.json({ ok: true });
});

router.post("/service-subcategories/assign", async (req, res) => {
  const body = z.object({
    submissionIds: z.array(subcategoryId).min(1).max(500),
    subcategoryId: subcategoryId.nullable(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "اختر خدمة واحدة على الأقل" });
  const ids = [...new Set(body.data.submissionIds)];
  const result = await db.transaction(async tx => {
    let change: { subcategoryId: number | null; category?: string } = { subcategoryId: null };
    if (body.data.subcategoryId != null) {
      const [target] = await tx.select().from(serviceSubcategoriesTable)
        .where(eq(serviceSubcategoriesTable.id, body.data.subcategoryId)).limit(1);
      if (!target) return false;
      change = { subcategoryId: target.id, category: target.categoryKey };
    }
    const found = await tx.select({ id: serviceProviderSubmissionsTable.id }).from(serviceProviderSubmissionsTable)
      .where(inArray(serviceProviderSubmissionsTable.id, ids)).for("update");
    if (found.length !== ids.length) return false;
    // Classification only: approval and publication state are untouched.
    await tx.update(serviceProviderSubmissionsTable).set(change).where(inArray(serviceProviderSubmissionsTable.id, ids));
    await tx.update(serviceProvidersTable).set(change).where(inArray(serviceProvidersTable.submissionId, ids));
    return true;
  });
  if (!result) return res.status(404).json({ error: "التصنيف أو الخدمة غير موجودة" });
  return res.json({ ok: true });
});

router.patch("/service-subcategories/:id", async (req, res) => {
  const id = subcategoryId.safeParse(Number(req.params.id));
  const body = z.object({ labelAr: subcategoryName.optional(), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!id.success || !body.success || !Object.keys(body.data).length) return res.status(400).json({ error: "اكتب اسم التصنيف بالعربية" });
  const [row] = await db.select().from(serviceSubcategoriesTable).where(eq(serviceSubcategoriesTable.id, id.data)).limit(1);
  if (!row) return res.status(404).json({ error: "التصنيف غير موجود" });
  if (body.data.labelAr && await hasSameName(row.categoryKey, body.data.labelAr, row.id)) {
    return res.status(409).json({ error: DUPLICATE_SUBCATEGORY });
  }
  await db.update(serviceSubcategoriesTable).set(body.data).where(eq(serviceSubcategoriesTable.id, row.id));
  return res.json({ ok: true });
});

router.delete("/service-subcategories/:id", async (req, res) => {
  const id = subcategoryId.safeParse(Number(req.params.id));
  if (!id.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const { linked } = await subcategoryLinks();
  if (linked.get(id.data)?.size) {
    return res.status(409).json({ error: "هذا التصنيف مرتبط بخدمات. عطّله أو انقل خدماته أولاً" });
  }
  // The restricting foreign key also refuses a link created after this check.
  await db.delete(serviceSubcategoriesTable).where(eq(serviceSubcategoriesTable.id, id.data));
  return res.json({ ok: true });
});

/* ── Expense Categories ──────────────────────────────────────── */

const DEFAULT_EXPENSE_CATS = [
  { name: "الرواتب",     emoji: "💰", color: "blue",   isOther: false, sortOrder: 0 },
  { name: "الكهرباء",    emoji: "⚡", color: "yellow", isOther: false, sortOrder: 1 },
  { name: "الماء",       emoji: "💧", color: "cyan",   isOther: false, sortOrder: 2 },
  { name: "الإنترنت",    emoji: "🌐", color: "purple", isOther: false, sortOrder: 3 },
  { name: "الصيانة",     emoji: "🔧", color: "orange", isOther: false, sortOrder: 4 },
  { name: "المستلزمات",  emoji: "📦", color: "green",  isOther: false, sortOrder: 5 },
  { name: "أخرى",        emoji: "✨", color: "slate",  isOther: true,  sortOrder: 6 },
];

router.get("/expense-categories", async (_req, res) => {
  let rows = await db.select().from(expenseCategoriesTable).orderBy(expenseCategoriesTable.sortOrder, expenseCategoriesTable.createdAt);
  if (rows.length === 0) {
    rows = await insertRecords(db, expenseCategoriesTable, DEFAULT_EXPENSE_CATS);
  }
  return res.json(rows);
});

router.post("/expense-categories", async (req, res) => {
  const body = z.object({
    name: z.string().min(1),
    emoji: z.string().default("✨"),
    color: z.string().default("slate"),
    isOther: z.boolean().default(false),
    sortOrder: z.number().int().default(0),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const [row] = await insertRecords(db, expenseCategoriesTable, body.data);
  return res.status(201).json(row);
});

router.patch("/expense-categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    name: z.string().min(1).optional(),
    emoji: z.string().optional(),
    color: z.string().optional(),
    isOther: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  await db.update(expenseCategoriesTable).set(body.data).where(eq(expenseCategoriesTable.id, id));
  return res.json({ ok: true });
});

router.delete("/expense-categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(expenseCategoriesTable).where(eq(expenseCategoriesTable.id, id));
  return res.json({ ok: true });
});

/* ── Site Settings ───────────────────────────── */

router.get("/settings", requirePlatformSettingsAdmin, async (_req, res) => {
  const rows = await db.select().from(siteSettingsTable);
  const map: Record<string, string> = {};
  for (const row of rows) {
    if (row.key.startsWith(REMINDER_PREVIEW_PREFIX) || row.key.startsWith(FINANCE_SECTION_KEY_PREFIX)) continue;
    map[row.key] = row.value;
  }
  return res.json({ ...map, ...effectiveSubmissionTemplates(map) });
});

/* ── Service Provider Submissions (Admin) ──────────────────── */

router.get("/service-providers", requirePublishedServicesAdmin, async (_req, res) => {
  const ownerNames = await inventoryOwnerNames();
  const rows = await db
    .select({
      id: serviceProviderSubmissionsTable.id,
      ownerId: serviceProviderSubmissionsTable.ownerId,
      submissionId: serviceProviderSubmissionsTable.id,
      businessName: serviceProviderSubmissionsTable.businessName,
      category: serviceProviderSubmissionsTable.category,
      categoryLabel: serviceCategoriesTable.labelAr,
      region: serviceRegionsCatalogTable.name,
      serviceRegionId: serviceProviderSubmissionsTable.serviceRegionId,
      serviceCityId: serviceProviderSubmissionsTable.serviceCityId,
      descriptionAr: serviceProviderSubmissionsTable.descriptionAr,
      city: serviceProviderSubmissionsTable.city,
      whatsappNumber: serviceProviderSubmissionsTable.whatsappNumber,
      pricingUnit: serviceProviderSubmissionsTable.pricingUnit,
      isActive: sql<boolean>`COALESCE(${serviceProvidersTable.isActive}, false)`,
      publicationStatus: sql<string>`CASE
        WHEN ${serviceProvidersTable.id} IS NULL THEN 'unpublished'
        WHEN ${serviceProvidersTable.isActive} THEN 'published'
        ELSE 'paused' END`,
      createdAt: serviceProviderSubmissionsTable.createdAt,
    })
    .from(serviceProviderSubmissionsTable)
    .leftJoin(
      serviceCategoriesTable,
      eq(serviceProviderSubmissionsTable.category, serviceCategoriesTable.key),
    )
    .leftJoin(serviceProvidersTable, eq(serviceProvidersTable.submissionId, serviceProviderSubmissionsTable.id))
    .leftJoin(serviceRegionsCatalogTable, eq(serviceProviderSubmissionsTable.serviceRegionId, serviceRegionsCatalogTable.id))
    .where(eq(serviceProviderSubmissionsTable.status, "approved"))
    .orderBy(serviceProviderSubmissionsTable.createdAt);
  return res.json(rows.reverse().map(({ ownerId, ...row }) => ({
    ...row, ownerName: ownerNames.get(ownerId ?? "") ?? null,
  })));
});

router.get("/service-submissions", requireChaletApprovalsAdmin, async (_req, res) => {
  const [rows, categories, regions, ownerProfiles] = await Promise.all([
    db
      .select()
      .from(serviceProviderSubmissionsTable)
      .orderBy(serviceProviderSubmissionsTable.createdAt),
    db.select({ key: serviceCategoriesTable.key, labelAr: serviceCategoriesTable.labelAr }).from(serviceCategoriesTable),
    db.select({ id: serviceRegionsCatalogTable.id, name: serviceRegionsCatalogTable.name }).from(serviceRegionsCatalogTable),
    inventoryOwnerProfiles(),
  ]);
  const categoryLabels = new Map(categories.map(category => [category.key, category.labelAr]));
  const regionNames = new Map(regions.map(region => [region.id, region.name]));
  const policies = await getServiceSubmissionCancellationPolicies(rows.map((r) => r.id));
  return res.json(rows.reverse().map(row => {
    const profile = row.ownerId ? ownerProfiles.get(row.ownerId) : undefined;
    const policy = policies.get(row.id) ?? resolveCancellationPolicy(null);
    return {
      ...row,
      categoryLabel: categoryLabels.get(row.category) ?? null,
      regionName: row.serviceRegionId != null ? (regionNames.get(row.serviceRegionId) ?? null) : null,
      ownerName: profile?.name ?? null,
      ownerPhone: profile?.phone ?? null,
      ownerEmail: profile?.email ?? null,
      ...policy,
    };
  }));
});

router.patch("/service-submissions/:id/status", requireChaletApprovalsAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    status: z.enum(["pending", "approved", "rejected", "needs_revision"]),
    adminNote: z.string().max(2000).optional(),
  }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const adminNote = body.data.adminNote?.trim();
  if (["rejected", "needs_revision"].includes(body.data.status) && !adminNote) {
    return res.status(400).json({ error: "يجب كتابة سبب الرفض أو طلب التعديل" });
  }

  const updateData: Record<string, unknown> = {
    status: body.data.status,
    adminNote: adminNote || null,
  };

  let notice: SubmissionNotice | undefined;
  const result = await db.transaction(async (tx) => {
    const [submission] = await tx.select().from(serviceProviderSubmissionsTable)
      .where(eq(serviceProviderSubmissionsTable.id, id)).for("update").limit(1);
    if (!submission) return { conflict: false, missing: true };
    if (body.data.status === "approved") {
      if (submission) {
        const linkedProvider = await tx
          .select({ id: serviceProvidersTable.id })
          .from(serviceProvidersTable)
          .where(eq(serviceProvidersTable.submissionId, submission.id))
          .limit(1);

        if (linkedProvider.length > 0) {
          await tx.update(serviceProvidersTable)
            .set({ instagramAccount: submission.instagramAccount, category: submission.category, subcategoryId: submission.subcategoryId, isActive: true })
            .where(eq(serviceProvidersTable.id, linkedProvider[0].id));
        }

        if (linkedProvider.length === 0) {
          const legacyProviders = await tx
            .select({ id: serviceProvidersTable.id })
            .from(serviceProvidersTable)
            .where(and(
              isNull(serviceProvidersTable.submissionId),
              sql`NOT ${sqlDistinct(serviceProvidersTable.ownerId,sql`${submission.ownerId}`)}`,
              eq(serviceProvidersTable.businessName, submission.businessName),
              eq(serviceProvidersTable.category, submission.category),
              eq(serviceProvidersTable.city, submission.city),
              eq(serviceProvidersTable.whatsappNumber, submission.whatsappNumber),
            ))
            .for("update")
            .limit(2);

          if (legacyProviders.length > 1) {
            return { conflict: true };
          }

          if (legacyProviders.length === 1) {
            await tx
              .update(serviceProvidersTable)
              .set({ submissionId: submission.id, subcategoryId: submission.subcategoryId, instagramAccount: submission.instagramAccount, isActive: true })
              .where(and(
                eq(serviceProvidersTable.id, legacyProviders[0].id),
                isNull(serviceProvidersTable.submissionId),
              ));
          } else {
            await writeRecords(tx, serviceProvidersTable, {
              submissionId: submission.id,
              ownerId: submission.ownerId ?? null,
              businessName: submission.businessName,
              category: submission.category,
              subcategoryId: submission.subcategoryId,
              serviceRegionId: submission.serviceRegionId,
              serviceCityId: submission.serviceCityId,
              city: submission.city,
              descriptionAr: submission.descriptionAr ?? undefined,
              whatsappNumber: submission.whatsappNumber,
              instagramAccount: submission.instagramAccount,
              logoUrl: submission.logoUrl ?? undefined,
              galleryPhotos: submission.galleryPhotos ?? [],
              videoUrl: submission.videoUrl ?? undefined,
              yearsOfExperience: submission.yearsOfExperience ?? undefined,
              pricingUnit: submission.pricingUnit ?? undefined,
              dailyCapacity: submission.dailyCapacity ?? undefined,
              requiresInsurance: submission.requiresInsurance,
              requiresContract: submission.requiresContract,
              contractText: submission.contractText ?? null,
              includeElectronicSignature: submission.includeElectronicSignature,
              insuranceAmount: submission.requiresInsurance ? submission.insuranceAmount : null,
              coverageTags: submission.coverageTags ?? [],
              customFeatureTags: submission.customFeatureTags ?? [],
              isActive: true,
            }, { conflict: { action: "ignore", ...{
              target: serviceProvidersTable.submissionId,
              // Legacy databases use a partial unique index for non-null links.
              // The predicate also works with a full unique constraint.
              where: sql`${serviceProvidersTable.submissionId} IS NOT NULL`,
            } } });
          }
        }
      }
    }

    if (body.data.status !== "approved") {
      await tx.update(serviceProvidersTable).set({ isActive: false })
        .where(eq(serviceProvidersTable.submissionId, id));
    }
    if (body.data.status === "approved") {
      const [approved] = await tx.select({ ownerId: serviceProviderSubmissionsTable.ownerId })
        .from(serviceProviderSubmissionsTable).where(eq(serviceProviderSubmissionsTable.id, id)).limit(1);
      if (approved?.ownerId) await activateOwnerTrial(approved.ownerId, tx);
    }
    await tx
      .update(serviceProviderSubmissionsTable)
      .set(updateData)
      .where(eq(serviceProviderSubmissionsTable.id, id));

    notice = {
      kind: "service", id, ownerId: submission.ownerId, activityName: submission.businessName,
      phone: submission.whatsappNumber, previousStatus: submission.status,
      status: body.data.status, previousNote: submission.adminNote, adminNote,
    };
    return { conflict: false };
  });

  if ("missing" in result && result.missing) return res.status(404).json({ error: "الطلب غير موجود" });
  if (result.conflict) {
    return res.status(409).json({
      error: "تعذر ربط الطلب تلقائياً لوجود أكثر من مزود مطابق",
    });
  }
  if (body.data.status === "approved") {
    const [publishedProvider] = await db
      .select({ id: serviceProvidersTable.id })
      .from(serviceProvidersTable)
      .where(eq(serviceProvidersTable.submissionId, id))
      .limit(1);
    if (publishedProvider) {
      const subPolicies = await getServiceSubmissionCancellationPolicies([id]);
      const policy = subPolicies.get(id);
      if (policy) {
        await freezeSignedServiceContracts(publishedProvider.id);
        await saveServiceProviderCancellationPolicy(publishedProvider.id, policy);
      }
    }
  }

  if (notice) await notifySubmissionDecision(notice, (details, message) => req.log.warn(details, message));
  return res.json({ ok: true });
});

/* A free-text category typed by an owner: make it official, or file the service under an approved one. */
router.post("/service-submissions/:id/category", requireChaletApprovalsAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.discriminatedUnion("action", [
    z.object({ action: z.literal("adopt") }),
    z.object({ action: z.literal("link"), categoryKey: z.string().min(1), subcategoryId: z.number().int().positive().max(2147483647).nullable().optional() }),
  ]).safeParse(req.body);
  if (!Number.isSafeInteger(id) || id <= 0 || !body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  if (body.data.action === "adopt" && !req.isSuperAdmin && !staffHasPermission(req.adminStaff?.permissions, "serviceCatalog")) {
    return res.status(403).json({ error: "اعتماد فئة رسمية يتطلب صلاحية إدارة فئات الخدمات" });
  }

  const result = await db.transaction(async (tx) => {
    const [submission] = await tx.select({ category: serviceProviderSubmissionsTable.category })
      .from(serviceProviderSubmissionsTable).where(eq(serviceProviderSubmissionsTable.id, id)).for("update").limit(1);
    if (!submission) return { status: 404, error: "الطلب غير موجود" };
    const typed = submission.category;
    const categories = await tx.select().from(serviceCategoriesTable);
    if (categories.some(category => category.key === typed)) return { status: 409, error: "فئة هذه الخدمة معتمدة بالفعل، حدّث الصفحة" };

    if (body.data.action === "link") {
      const { categoryKey, subcategoryId = null } = body.data;
      const target = categories.find(category => category.key === categoryKey && category.isActive);
      if (!target) return { status: 400, error: "اختر فئة معتمدة ومفعّلة" };
      if (subcategoryId != null && !(await isAllowedSubcategory(target.key, subcategoryId, null, tx))) return { status: 400, error: INVALID_SUBCATEGORY };
      await tx.update(serviceProviderSubmissionsTable).set({ category: target.key, subcategoryId }).where(eq(serviceProviderSubmissionsTable.id, id));
      await tx.update(serviceProvidersTable).set({ category: target.key, subcategoryId }).where(eq(serviceProvidersTable.submissionId, id));
      return { status: 200, categoryKey: target.key };
    }

    const name = serviceCategoryCreationSchema.safeParse({ labelAr: typed, sortOrder: Math.max(0, ...categories.map(c => c.sortOrder)) + 1 });
    if (!name.success) return { status: 400, error: "اسم الفئة يجب أن يكون بالعربية لاعتماده" };
    const existing = categories.find(category => category.labelAr.trim() === name.data.labelAr);
    const categoryKey = existing?.key ?? name.data.key;
    if (!existing) await insertRecords(tx, serviceCategoriesTable, name.data);
    else if (!existing.isActive) await tx.update(serviceCategoriesTable).set({ isActive: true }).where(eq(serviceCategoriesTable.id, existing.id));
    // Every service that typed the same name belongs to the newly approved category.
    await tx.update(serviceProviderSubmissionsTable).set({ category: categoryKey }).where(eq(serviceProviderSubmissionsTable.category, typed));
    await tx.update(serviceProvidersTable).set({ category: categoryKey }).where(eq(serviceProvidersTable.category, typed));
    return { status: 200, categoryKey };
  });

  if (result.error) return res.status(result.status).json({ error: result.error });
  return res.json({ ok: true, categoryKey: result.categoryKey });
});

router.delete("/service-submissions/:id", requireChaletApprovalsAdmin, async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(serviceProviderSubmissionsTable).where(eq(serviceProviderSubmissionsTable.id, id));
  return res.json({ ok: true });
});

router.patch("/settings", requirePlatformSettingsAdmin, async (req, res) => {
  const body = z.record(z.string(), z.string()).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  if (Object.keys(body.data).some(key => key.startsWith(FINANCE_SECTION_KEY_PREFIX))) {
    return res.status(400).json({ error: "يُدار القسم المالي للملاك من جدول إدارة الملاك فقط" });
  }
  if (submissionTemplateKeys.some(key => key in body.data && !validSubmissionTemplateName(body.data[key]))) {
    return res.status(400).json({ error: "اسم قالب تقنيات يجب أن يحتوي على حروف إنجليزية صغيرة أو أرقام أو شرطة سفلية فقط، بحد أقصى ٥١٢ حرفاً وبدون مسافات. اتركه فارغاً لتعطيل الإشعار." });
  }
  if (["legal_entity_name_ar", "legal_entity_name_en"].some(key => (body.data[key]?.length ?? 0) > 250)) {
    return res.status(400).json({ error: "يجب ألا يتجاوز الاسم القانوني ٢٥٠ حرفاً." });
  }
  if (["home_seasons_badge", "home_seasons_title", "home_seasons_description"]
    .some(key => (body.data[key]?.length ?? 0) > auditSafeSettingValueLimits[key])) {
    return res.status(400).json({ error: "نصوص المواسم تتجاوز الحد المسموح: الشارة ١٢٠ حرفاً، والعنوان ٢٥٠ حرفاً، والوصف ٥٠٠ حرف." });
  }
  if ("photography_enabled" in body.data) {
    // Older clients echo the full GET response, including this read-only flag.
    // Accept an unchanged echo, but never change its dedicated lifecycle here.
    const [current] = await db.select({ value: siteSettingsTable.value })
      .from(siteSettingsTable).where(eq(siteSettingsTable.key, "photography_enabled"));
    if (body.data.photography_enabled !== (current?.value ?? "false")) {
      return res.status(400).json({ error: "غيّر حالة التصوير من قسم خدمات الملاك لضمان مزامنة البطاقة والحجز" });
    }
  }
  const entries = Object.entries(body.data).filter(([key]) => key !== "photography_enabled");
  if (!entries.length) return res.json({ ok: true, settings: {} });
  try {
    const saved = await db.transaction(async (tx) => {
      const updatedAt = new Date();
      for (const [key, value] of entries) {
        await writeRecords(tx, siteSettingsTable, { key, value, updatedAt }, {
          conflict: { action: "update", target: siteSettingsTable.key, set: { value, updatedAt } },
        });
      }
      const rows = await tx.select({ key: siteSettingsTable.key, value: siteSettingsTable.value })
        .from(siteSettingsTable)
        .where(inArray(siteSettingsTable.key, entries.map(([key]) => key)));
      const settings = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
      if (entries.some(([key, value]) => settings[key] !== value)) {
        throw new Error("Settings read-back verification failed");
      }
      return settings;
    });
    return res.json({ ok: true, settings: saved });
  } catch (err) {
    logger.error({ errorName: err instanceof Error ? err.name : "unknown" }, "Failed to save general settings transaction");
    return res.status(500).json({ error: "تعذر حفظ الإعدادات؛ لم تُحفظ أي تغييرات. يرجى إعادة المحاولة." });
  }
});

/* ── Smart admin dashboard ───────────────────────────────────
 * Keep this response deliberately small: it is intended for the admin
 * overview cards and their action queues, not for full ticket management. */
const expiringSubscriptionWhere = sql`
  os.expires_at IS NOT NULL
  AND os.expires_at >= NOW()
  AND os.expires_at <= ${addSqlDays(sql`NOW()`,5)}
  AND LOWER(os.status) NOT IN ('cancelled', 'canceled', 'expired')
`;

router.get("/expiring-subscriptions", requireSuperAdmin, async (req, res) => {
  const page = z.coerce.number().int().min(1).max(10000).safeParse(req.query.page ?? 1);
  if (!page.success) return res.status(400).json({ error: "رقم الصفحة غير صالح" });
  const pageSize = 20;
  const offset = (page.data - 1) * pageSize;
  const [result, count] = await Promise.all([
    db.execute<{
      id: number; owner_id: string; owner_name: string | null; plan: string;
      expires_at: Date; days_remaining: string;
    }>(sql`
      SELECT os.id, os.owner_id,
        COALESCE(NULLIF(TRIM((SELECT oa.full_name FROM owner_applications oa
          LEFT JOIN owner_account_links account ON account.owner_application_id=oa.id
          WHERE oa.deleted_at IS NULL AND (account.user_id=os.owner_id OR os.owner_id=${sqlOwnerId(sql`oa.id`)})
          LIMIT 1)), ''), os.owner_id) AS owner_name,
        os.plan, os.expires_at,
        ${sqlRemainingDays(sql`os.expires_at`)} AS days_remaining
      FROM owner_subscriptions os
      WHERE ${expiringSubscriptionWhere}
      ORDER BY os.expires_at ASC, os.id ASC
      LIMIT ${pageSize} OFFSET ${offset}
    `),
    db.execute<{ count: string }>(sql`
      SELECT COUNT(*) AS count FROM owner_subscriptions os
      WHERE ${expiringSubscriptionWhere}
    `),
  ]);
  return res.json({
    total: Number(count.rows[0]?.count ?? 0),
    page: page.data,
    pageSize,
    rows: result.rows.map((row) => ({
      id: row.id,
      ownerId: row.owner_id,
      ownerName: row.owner_name,
      plan: row.plan,
      expiresAt: row.expires_at,
      daysRemaining: Number(row.days_remaining),
    })),
  });
});

router.get(["/dashboard", "/smart-dashboard"], requireGlobalFinancialsAdmin, async (_req, res) => {
  const expiring = await db.execute<{
    id: number; owner_id: string; owner_name: string | null; property_name: string | null;
    plan: string; status: string; expires_at: Date; days_remaining: string;
  }>(sql`
    SELECT os.id, os.owner_id,
           COALESCE(NULLIF(TRIM(oa.full_name), ''),
             (SELECT name_ar FROM chalet_submissions WHERE owner_id=os.owner_id ORDER BY created_at DESC LIMIT 1),
             os.owner_id) AS owner_name,
           (SELECT name_ar FROM chalet_submissions WHERE owner_id=os.owner_id ORDER BY created_at DESC LIMIT 1) AS property_name,
           os.plan, os.status, os.expires_at,
           ${sqlRemainingDays(sql`os.expires_at`)} AS days_remaining
    FROM owner_subscriptions os
    LEFT JOIN owner_applications oa
      ON ${sqlOwnerId(sql`oa.id`)} = os.owner_id
    WHERE ${expiringSubscriptionWhere}
    ORDER BY os.expires_at ASC
    LIMIT 100
  `);
  const inquiries = await db.execute<{
    id: number; name: string; phone: string | null; email: string | null;
    message: string; status: string; admin_notes: string | null;
    created_at: Date; updated_at: Date;
  }>(sql`
    SELECT id, name, phone, email, message,
           CASE LOWER(status)
             WHEN 'read' THEN 'in_progress'
             WHEN 'replied' THEN 'answered'
             ELSE LOWER(status)
           END AS status,
           admin_notes, created_at, updated_at
    FROM contact_inquiries
    WHERE LOWER(status) NOT IN ('answered', 'replied')
    ORDER BY updated_at DESC, created_at DESC
    LIMIT 100
  `);
  const support = await db.execute<{
    id: number; owner_id: string; owner_name: string | null; subject: string;
    status: string; created_at: Date;
  }>(sql`
    SELECT s.id, s.owner_id,
           ${supportOwnerNameSql} AS owner_name,
           s.subject, s.status, s.created_at
    FROM owner_support_requests s
    ${supportIdentityJoinsSql}
    WHERE LOWER(COALESCE(s.status, 'new')) IN ('new', 'in_progress')
    ORDER BY s.created_at ASC
    LIMIT 100
  `);

  const [expiringCount, inquiryCount, supportCount] = await Promise.all([
    db.execute<{ count: string }>(sql`
      SELECT COUNT(*) AS count FROM owner_subscriptions os
      WHERE ${expiringSubscriptionWhere}
    `),
    db.execute<{ count: string }>(sql`
      SELECT COUNT(*) AS count FROM contact_inquiries
      WHERE LOWER(status) NOT IN ('answered', 'replied')
    `),
    db.execute<{ count: string }>(sql`
      SELECT COUNT(*) AS count FROM owner_support_requests
      WHERE LOWER(COALESCE(status, 'new')) IN ('new', 'in_progress')
    `),
  ]);

  const totalExpiring = Number(expiringCount.rows[0]?.count ?? 0);
  const totalInquiries = Number(inquiryCount.rows[0]?.count ?? 0);
  const totalSupport = Number(supportCount.rows[0]?.count ?? 0);

  return res.json({
    counts: {
      expiringSubscriptions: totalExpiring,
      unansweredInquiries: totalInquiries,
      pendingSupportRequests: totalSupport,
    },
    expiringSubscriptions: expiring.rows.map((row) => ({
      id: row.id,
      ownerId: row.owner_id,
      ownerName: row.owner_name,
      propertyName: row.property_name,
      plan: row.plan,
      status: row.status,
      expiresAt: row.expires_at,
      daysRemaining: Number(row.days_remaining),
    })),
    unansweredInquiries: inquiries.rows.map((row) => ({
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
    })),
    pendingSupportRequests: support.rows.map((row) => ({
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
    })),
    alerts: [
      ...(totalExpiring > 0 ? [{
        type: "subscription_expiry",
        severity: "high",
        title: "اشتراكات قريبة من الانتهاء",
        description: `${totalExpiring} اشتراك ينتهي خلال ٥ أيام أو أقل`,
        entityId: "expiring-subscriptions",
      }] : []),
      ...(totalInquiries > 0 ? [{
        type: "contact_inquiries",
        severity: "medium",
        title: "رسائل تواصل تنتظر المتابعة",
        description: `${totalInquiries} رسالة لم تُجب بعد`,
        entityId: "contact-inquiries",
        messageCreatedAt: inquiries.rows[0]?.created_at,
      }] : []),
      ...(totalSupport > 0 ? [{
        type: "owner_support",
        severity: "high",
        title: "طلبات دعم ملاك تنتظر الرد",
        description: `${totalSupport} طلب دعم يحتاج إلى إجراء`,
        entityId: "owner-support",
        messageCreatedAt: support.rows[0]?.created_at,
      }] : []),
    ],
  });
});

router.get("/contact-inquiries", requireSupportDisputesAdmin, async (_req, res) => {
  const rows = await db
    .select({
      id: contactInquiriesTable.id,
      name: contactInquiriesTable.name,
      phone: contactInquiriesTable.phone,
      email: contactInquiriesTable.email,
      message: contactInquiriesTable.message,
      status: contactInquiriesTable.status,
      admin_notes: contactInquiriesTable.adminNotes,
      created_at: contactInquiriesTable.createdAt,
      updated_at: contactInquiriesTable.updatedAt,
    })
    .from(contactInquiriesTable)
    .orderBy(sql`${contactInquiriesTable.createdAt} DESC`)
    .limit(200);
  return res.json(rows.map((row) => ({
    ...row,
    status: row.status === "read" ? "in_progress" : row.status === "replied" ? "answered" : row.status,
    adminNotes: row.admin_notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })));
});

router.patch(["/contact-inquiries/:id/status", "/contact-inquiries/:id"], requireSupportDisputesAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({
    status: z.enum(["new", "in_progress", "answered", "read", "replied"]),
    adminNotes: z.string().max(5000).nullable().optional(),
    adminNote: z.string().max(5000).nullable().optional(),
  }).safeParse(req.body);
  if (!body.success || !Number.isFinite(id)) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const status = body.data.status === "read" ? "in_progress" : body.data.status === "replied" ? "answered" : body.data.status;
  const adminNotes = body.data.adminNotes !== undefined ? body.data.adminNotes : body.data.adminNote;
  const [updated] = await updateRecords(db, contactInquiriesTable, { status, ...(adminNotes !== undefined ? { adminNotes } : {}) }, eq(contactInquiriesTable.id, id), { id: contactInquiriesTable.id, status: contactInquiriesTable.status, adminNotes: contactInquiriesTable.adminNotes, updatedAt: contactInquiriesTable.updatedAt });
  if (!updated) return res.status(404).json({ error: "الاستفسار غير موجود" });
  return res.json({ ok: true, ...updated });
});

/* ── Owner Support Requests ──────────────────────────────── */
const supportOwnerNameSql = sql`COALESCE(
  NULLIF(TRIM(linked_oa.full_name), ''),
  CASE WHEN NOT ${sqlRegex(sql`TRIM(COALESCE(s.owner_name, ''))`,"^owner_[0-9]+$")}
    THEN NULLIF(NULLIF(TRIM(s.owner_name), ''), s.owner_id) END,
  NULLIF(TRIM((SELECT full_name FROM owner_applications
    WHERE phone=(SELECT whatsapp_number FROM chalet_submissions WHERE owner_id=s.owner_id LIMIT 1)
    ORDER BY id LIMIT 1)), ''), 'مالك غير مسمى')`;
const supportIdentityJoinsSql = sql`
  LEFT JOIN owner_account_links oal ON oal.user_id = s.owner_id
    AND NOT ${sqlRegex(sql`s.owner_id`,"^owner_[0-9]+$")}
  LEFT JOIN owner_applications linked_oa ON (
    (${sqlRegex(sql`s.owner_id`,"^owner_[1-9][0-9]*$")} AND ${sqlOwnerId(sql`linked_oa.id`)}=s.owner_id)
    OR (NOT ${sqlRegex(sql`s.owner_id`,"^owner_[1-9][0-9]*$")} AND linked_oa.id=oal.owner_application_id))`;
const supportTicketColumnsSql = sql`
  s.id, s.owner_id, COALESCE((SELECT user_id FROM owner_account_links WHERE owner_application_id=linked_oa.id
    AND NOT ${sqlRegex(sql`user_id`,"^owner_[0-9]+$")} LIMIT 1), s.owner_id) AS owner_group_id,
  ${supportOwnerNameSql} AS owner_name, s.subject, s.message, s.status,
  ${sqlArrayFallback(sql`s.attachment_urls`,sql`s.attachment_url`,"attachment_urls")} AS attachment_urls,
  s.admin_reply, s.admin_reply_at,
  ${sqlArrayFallback(sql`s.admin_attachment_urls`,sql`s.admin_attachment_url`,"admin_attachment_urls")} AS admin_attachment_urls,
  s.is_read_by_owner, s.created_at, ${supportMessagesSql(sql`s.id`)} AS messages`;
router.get("/support-requests", requireSupportDisputesAdmin, async (req, res) => {
  try {
    const ownerId = req.query.ownerId as string | undefined;
    const ownerIds = ownerId ? [ownerId] : [];
    if (ownerId?.startsWith("owner_")) {
      const applicationId = Number(ownerId.slice("owner_".length));
      if (Number.isFinite(applicationId)) {
        const linked = await db.execute<{ user_id: string }>(
          sql`SELECT user_id FROM owner_account_links WHERE owner_application_id = ${applicationId}
            AND NOT ${sqlRegex(sql`user_id`,"^owner_[0-9]+$")} LIMIT 1`
        );
        if (linked.rows[0]?.user_id) ownerIds.push(linked.rows[0].user_id);
      }
    } else if (ownerId) {
      const linked = await db.execute<{ owner_application_id: number }>(
        sql`SELECT owner_application_id FROM owner_account_links WHERE user_id = ${ownerId} LIMIT 1`
      );
      if (linked.rows[0]?.owner_application_id) {
        ownerIds.push(`owner_${linked.rows[0].owner_application_id}`);
      }
    }
    const uniqueOwnerIds = Array.from(new Set(ownerIds));
    // Resolve reserved owner aliases directly; external IDs use their durable link.
    // Names are presentation data only and never alter ticket authorization.
    const result = await db.execute(
      ownerId
        ? sql`SELECT ${supportTicketColumnsSql}
              FROM owner_support_requests s
              ${supportIdentityJoinsSql}
               WHERE s.owner_id IN (${sql.join(uniqueOwnerIds.map((id) => sql`${id}`), sql`, `)})
              ORDER BY s.created_at DESC LIMIT 300`
        : sql`SELECT ${supportTicketColumnsSql}
              FROM owner_support_requests s
              ${supportIdentityJoinsSql}
              ORDER BY s.created_at DESC LIMIT 300`
    );
    return res.json((result as any).rows);
  } catch (err) {
    console.error("[GET /admin/support-requests]", err);
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

router.patch("/support-requests/:id/status", requireSupportDisputesAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ status: z.enum(["new", "in_progress", "resolved"]) }).safeParse(req.body);
  if (!body.success || !Number.isFinite(id)) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const updated = await updateRecords(db, supportRequestsQueryTable, { status: body.data.status },
    eq(supportRequestsQueryTable.id, id), { status: supportRequestsQueryTable.status });
  if (!updated.length) return res.status(404).json({ error: "الطلب غير موجود" });
  return res.json({ ok: true, status: updated[0].status });
});

router.post("/support-requests/:id/reply", requireSupportDisputesAdmin, adminReplyUpload.array("files", 10), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const reply = (req.body?.reply ?? "").trim();
  if (!reply) return res.status(400).json({ error: "نص الرد مطلوب" });
  if (reply.length > 2000) return res.status(400).json({ error: "الرد طويل جداً" });

  /* Upload attachments if provided */
  const adminAttachmentUrls: string[] = [];
  const files = (req as any).files as Express.Multer.File[] | undefined;
  if (files && files.length > 0) {
    for (const file of files) {
      try {
        const isImage = file.mimetype.startsWith("image/");
        const isPdf   = file.mimetype === "application/pdf" || file.originalname?.endsWith(".pdf");
        let buffer: Buffer; let contentType: string; let ext: string;
        if (isPdf) {
          buffer = file.buffer; contentType = "application/pdf"; ext = "pdf";
        } else if (isImage) {
          buffer = await sharp(file.buffer).resize({ width: 2048, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
          contentType = "image/webp"; ext = "webp";
        } else {
          continue;
        }
        const url = await adminReplyStorageSvc.uploadBuffer(buffer, contentType, ext);
        adminAttachmentUrls.push(url);
      } catch (uploadErr) {
        req.log.error({ err: uploadErr }, "Support reply attachment upload failed");
        return res.status(502).json({ error: "تعذّر رفع مرفق الرد. لم يُحفظ الرد، أعد المحاولة." });
      }
    }
  }

  try {
    const ticket = await db.transaction(async tx => {
      const locked = await tx.execute(sql`SELECT status FROM owner_support_requests WHERE id = ${id} FOR UPDATE`);
      if (!locked.rows[0]) return null;
      if (isSupportClosed(locked.rows[0].status)) throw new SupportTicketClosedError();
      await preserveLegacySupportReply(tx, id);
      await writeRecords(tx, supportMessagesQueryTable, {
        ticketId: id, authorRole: "admin", authorId: String(req.adminStaff?.id ?? req.user?.id ?? "superadmin"),
        authorName: req.adminStaff?.name ?? "فريق الدعم", body: reply, attachmentUrls: adminAttachmentUrls,
      });
      const updated = await updateRecords(tx, supportRequestsQueryTable, {
        adminReply: reply, adminReplyAt: sql`NOW()`, status: "replied", isReadByOwner: false,
        adminAttachmentUrls, adminAttachmentUrl: null,
      }, eq(supportRequestsQueryTable.id, id), { id: supportRequestsQueryTable.id });
      if (!updated.length) return null;
      // The UPDATE retains its row lock until commit, so this snapshot belongs
      // to the same saved reply, not a concurrent administrator's later update.
      const saved = await tx.execute(sql`SELECT ${supportTicketColumnsSql}
        FROM owner_support_requests s ${supportIdentityJoinsSql} WHERE s.id = ${id}`);
      if (!saved.rows[0]) throw new Error("تعذّر قراءة التذكرة المحفوظة");
      return saved.rows[0];
    });
    if (!ticket) return res.status(404).json({ error: "الطلب غير موجود" });
    // Keep the old flat fields for existing callers; the UI consumes the full ticket.
    return res.json({ ok: true, ...ticket, ticket });
  } catch (err) {
    if (err instanceof SupportTicketClosedError) {
      return res.status(409).json({ error: "هذه التذكرة مغلقة. أعد فتحها أولاً لإرسال رد جديد." });
    }
    req.log.error({ err }, "Admin support reply failed");
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

/* ── Subscription Plans Management ──────────────────────── */

router.get("/subscription-reminder-preview", requireSuperAdmin, async (_req, res): Promise<void> => {
  const settings = await db.select({ key: siteSettingsTable.key, value: siteSettingsTable.value })
    .from(siteSettingsTable)
    .where(sql`${siteSettingsTable.key} LIKE ${`${REMINDER_PREVIEW_PREFIX}%`}`);
  const previews = settings.flatMap(({ key, value }) => {
    const preview = parseReminderPreview(value);
    return preview && key === `${REMINDER_PREVIEW_PREFIX}${preview.ownerId}` ? [preview] : [];
  });
  res.json({ previews });
});

router.post("/subscription-reminder-preview", requireSuperAdmin, async (req, res): Promise<void> => {
  const body = z.object({
    ownerId: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_:-]+$/),
    milestone: z.union([z.literal(3), z.literal(0)]),
  }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "اختر المالك ومرحلة المعاينة: ٣ أيام أو اليوم" });
    return;
  }

  const requestedId = body.data.ownerId;
  const owner = await db.execute<{ owner_id: string }>(sql`
    SELECT COALESCE(account.user_id, ${sqlOwnerId(sql`app.id`)}) AS owner_id
    FROM owner_applications app
    LEFT JOIN owner_account_links account ON account.owner_application_id = app.id
    WHERE app.deleted_at IS NULL
      AND (account.user_id = ${requestedId} OR ${sqlOwnerId(sql`app.id`)} = ${requestedId})
    LIMIT 1
  `);
  if (!owner.rows[0]) {
    res.status(404).json({ error: "المالك غير متاح للمعاينة؛ اختر حساب مالك يمكنه تسجيل الدخول" });
    return;
  }
  const ownerId = owner.rows[0].owner_id;
  const existing = await getReminderPreview(ownerId);
  if (existing?.milestone === body.data.milestone) {
    res.json({ ok: true, id: ownerId, previewUntil: existing.previewUntil });
    return;
  }

  const now = new Date();
  const milestone = body.data.milestone;
  const expiresAt = milestone === 3
    ? new Date(now.getTime() + 3 * 86_400_000)
    : (() => {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(now);
      const part = (type: string) => parts.find((item) => item.type === type)?.value;
      return new Date(`${part("year")}-${part("month")}-${part("day")}T23:59:59+03:00`);
    })();
  if (expiresAt <= now) {
    res.status(400).json({ error: "انتهى يوم الرياض؛ اختر المعاينة بعد بداية اليوم الجديد" });
    return;
  }
  const previewUntil = new Date(Math.min(now.getTime() + 60 * 60_000, expiresAt.getTime()));
  const preview = { ownerId, milestone, expiresAt: expiresAt.toISOString(), previewUntil: previewUntil.toISOString() };
  const remaining = milestone === 0 ? "اليوم" : "بعد ٣ أيام";
  const marker = `subscription-expiry:${expiresAt.getTime()}:${milestone}`;

  await db.transaction(async (tx) => {
    await writeRecords(tx, siteSettingsTable, { key: `${REMINDER_PREVIEW_PREFIX}${ownerId}`, value: JSON.stringify(preview), updatedAt: now }, { conflict: { action: "update", ...{
        target: siteSettingsTable.key,
        set: { value: JSON.stringify(preview), updatedAt: now },
      } } });
    await tx.insert(ownerNotificationsTable).values({
      ownerId,
      type: "subscription_expiry_reminder",
      message: `🧪 اختبار فقط: معاينة تنبيه انتهاء الاشتراك ${remaining}؛ اشتراكك الحقيقي لم يتغير.\u2063${marker}\u2063`,
    });
  });
  res.json({ ok: true, id: ownerId, previewUntil: preview.previewUntil });
});

router.delete("/subscription-reminder-preview/:id", requireSuperAdmin, async (req, res): Promise<void> => {
  const ownerId = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_:-]+$/)
    .safeParse(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  if (!ownerId.success) {
    res.status(400).json({ error: "معرّف المالك غير صحيح" });
    return;
  }
  await db.delete(siteSettingsTable).where(eq(siteSettingsTable.key, `${REMINDER_PREVIEW_PREFIX}${ownerId.data}`));
  res.json({ ok: true });
});

router.get("/subscription-reminder-log", requireSuperAdmin, async (_req, res): Promise<void> => {
  const [heartbeatSetting] = await db
    .select({ value: siteSettingsTable.value })
    .from(siteSettingsTable)
    .where(eq(siteSettingsTable.key, "subscription_expiry_reminder_heartbeat"))
    .limit(1);
  const heartbeatSchema = z.object({
    lastCheckAt: z.string().datetime({ offset: true }),
    status: z.enum(["success", "failure"]),
  });
  let heartbeat: z.infer<typeof heartbeatSchema> | null = null;
  if (heartbeatSetting?.value) {
    try {
      const parsed = heartbeatSchema.safeParse(JSON.parse(heartbeatSetting.value));
      if (parsed.success && Number.isFinite(Date.parse(parsed.data.lastCheckAt))) {
        heartbeat = parsed.data;
      }
    } catch {
      // Ignore malformed or legacy setting values; never expose raw setting contents.
    }
  }

  const notifications = await db.execute<{
    id: number;
    owner_id: string;
    owner_name: string | null;
    phone: string | null;
    message: string;
    created_at: Date;
  }>(sql`
    SELECT n.id, n.owner_id, n.message, n.created_at,
      oa.full_name AS owner_name,
      NULLIF(oa.phone, '') AS phone
    FROM (
      SELECT id, owner_id, message, created_at
      FROM owner_notifications
      WHERE type = 'subscription_expiry_reminder'
      ORDER BY created_at DESC
      LIMIT 200
    ) n
    LEFT JOIN owner_applications oa ON oa.id=(
      SELECT app.id
      FROM owner_applications app
      LEFT JOIN owner_account_links account ON account.owner_application_id = app.id
      WHERE app.deleted_at IS NULL
        AND (account.user_id = n.owner_id OR n.owner_id = ${sqlOwnerId(sql`app.id`)})
      LIMIT 1
    )
    ORDER BY n.created_at DESC
  `);

  const reminders = notifications.rows.flatMap((notification) => {
    const markerMatch = notification.message.match(/\u2063subscription-expiry:\d+:(5|3|0)\u2063/);
    if (!markerMatch) return [];
    const daysBeforeExpiry = Number(markerMatch[1]) as 5 | 3 | 0;
    const ownerName = notification.owner_name?.trim() || null;
    const phone = notification.phone?.trim() || null;
    let phoneDigits = (phone ?? "")
      .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/\D/g, "");
    if (phoneDigits.startsWith("00966")) phoneDigits = phoneDigits.slice(2);
    const validPhone = /^05\d{8}$|^5\d{8}$|^9665\d{8}$/.test(phoneDigits);
    return [{
      id: notification.id,
      ownerId: notification.owner_id,
      ownerName,
      phone,
      milestone: daysBeforeExpiry,
      createdAt: notification.created_at,
      isPreview: notification.message.startsWith("🧪 اختبار فقط:"),
      channels: {
        inApp: "created" as const,
        whatsapp: !phone ? "no_phone" as const
          : !validPhone ? "invalid_phone" as const
            : !ownerName ? "no_name" as const : "ready" as const,
      },
    }];
  });

  res.json({ heartbeat, reminders });
});

const PlanSchema = z.object({
  nameAr: z.string().trim().min(1),
  price: z.number().min(0),
  durationDays: z.number().int().min(1),
  trialDays: z.number().int().min(0).default(0),
  features: z.array(z.string()).default([]),
  scope: z.enum(["property", "full"]),
  chaletLimit: z.number().int().min(0).nullable(),
  serviceLimit: z.number().int().min(0).nullable(),
  extraChaletPrice: z.number().min(0).nullable().optional(),
  extraServicePrice: z.number().min(0).nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

function planSlugFromName(name: string): string {
  return name.normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-$/g, "");
}

router.get("/plans", async (_req, res) => {
  const plans = await db
    .select()
    .from(subscriptionPlansTable)
    .orderBy(subscriptionPlansTable.sortOrder, subscriptionPlansTable.id);
  return res.json(plans.filter((plan) => !isArchivedSubscriptionPlan(plan)));
});

router.post("/plans", async (req, res) => {
  const parsed = PlanSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات غير صحيحة", issues: parsed.error.issues });
  const {
    nameAr, price, durationDays, trialDays, features, scope, chaletLimit, serviceLimit,
    extraChaletPrice, extraServicePrice, isActive, sortOrder,
  } = parsed.data;
  const baseSlug = planSlugFromName(nameAr);
  if (!baseSlug) return res.status(400).json({ error: "اسم الخطة يجب أن يحتوي على حروف أو أرقام" });
  for (let suffix = 1; suffix <= 100; suffix++) {
    const slug = suffix === 1 ? baseSlug : `${baseSlug}-${suffix}`;
    const [plan] = await insertRecords(db, subscriptionPlansTable, {
        slug, nameAr, price: String(price), durationDays, trialDays, features,
        scope, chaletLimit, serviceLimit,
        extraChaletPrice: extraChaletPrice == null ? null : String(extraChaletPrice),
        extraServicePrice: extraServicePrice == null ? null : String(extraServicePrice),
        isActive, sortOrder,
      }, { conflict: { action: "ignore", target: subscriptionPlansTable.slug } });
    if (plan) return res.json(plan);
  }
  return res.status(409).json({ error: "تعذّر إضافة الخطة بهذا الاسم. جرّب اسماً مختلفاً." });
});

router.put("/plans/:id", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = PlanSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "بيانات غير صحيحة" });
  const [currentPlan] = await db.select({
    slug: subscriptionPlansTable.slug,
  }).from(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, id)).limit(1);
  if (!currentPlan) return res.status(404).json({ error: "الخطة غير موجودة" });
  if (currentPlan.slug === "trial" &&
      ((parsed.data.price !== undefined && parsed.data.price !== 0) ||
       (parsed.data.durationDays !== undefined && parsed.data.durationDays !== 30) ||
       (parsed.data.trialDays !== undefined && parsed.data.trialDays !== 30))) {
    return res.status(400).json({ error: "مدة وسعر الخطة التجريبية ثابتان: مجانية لمدة 30 يوماً" });
  }
  const { price, extraChaletPrice, extraServicePrice, ...rest } = parsed.data;
  const [plan] = await updateRecords(db, subscriptionPlansTable, {
      ...rest,
      ...(price !== undefined ? { price: String(price) } : {}),
      ...(extraChaletPrice !== undefined
        ? { extraChaletPrice: extraChaletPrice === null ? null : String(extraChaletPrice) }
        : {}),
      ...(extraServicePrice !== undefined
        ? { extraServicePrice: extraServicePrice === null ? null : String(extraServicePrice) }
        : {}),
    }, eq(subscriptionPlansTable.id, id));
  if (!plan) return res.status(404).json({ error: "الخطة غير موجودة" });
  return res.json(plan);
});

router.delete("/plans/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [plan] = await db.select({ slug: subscriptionPlansTable.slug })
    .from(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, id)).limit(1);
  if (plan?.slug === "trial") {
    return res.status(409).json({ error: "لا يمكن حذف الخطة التجريبية" });
  }
  await db.delete(subscriptionPlansTable).where(eq(subscriptionPlansTable.id, id));
  return res.json({ ok: true });
});

const PromoCodeBaseBody = z.object({
  code: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/),
  kind: z.enum(["percent", "fixed"]),
  value: z.number().positive(),
  usageLimit: z.number().int().positive().nullable().default(null),
  expiresAt: z.coerce.date().nullable().default(null),
  isActive: z.boolean().default(true),
});
const PromoCodeBody = PromoCodeBaseBody.superRefine((promo, ctx) => {
  if (promo.kind === "percent" && promo.value > 100) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message: "نسبة الخصم لا يمكن أن تتجاوز ١٠٠٪" });
  }
});

router.get("/promo-codes", requireSuperAdmin, async (_req, res) => {
  const codes = await db.select().from(subscriptionPromoCodesTable)
    .orderBy(subscriptionPromoCodesTable.createdAt, subscriptionPromoCodesTable.id);
  res.json(codes);
});

router.post("/promo-codes", requireSuperAdmin, async (req, res) => {
  const parsed = PromoCodeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "تحقّق من الرمز وقيمة الخصم وحدود استخدامه" });
    return;
  }
  const promo = parsed.data;
  const code = promo.code.toUpperCase();
  const [duplicate] = await db.select({ id: subscriptionPromoCodesTable.id })
    .from(subscriptionPromoCodesTable)
    .where(eq(subscriptionPromoCodesTable.code, code))
    .limit(1);
  if (duplicate) {
    res.status(409).json({ error: "رمز الخصم مستخدم بالفعل" });
    return;
  }
  const [created] = await insertRecords(db, subscriptionPromoCodesTable, {
    ...promo,
    code,
    value: String(promo.value),
  });
  res.status(201).json(created);
});

router.put("/promo-codes/:id", requireSuperAdmin, async (req, res) => {
  const params = z.coerce.number().int().positive().safeParse(req.params.id);
  const parsed = PromoCodeBaseBody.partial().safeParse(req.body);
  if (!params.success || !parsed.success || Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "بيانات تعديل الرمز غير صحيحة" });
    return;
  }
  const [current] = await db.select().from(subscriptionPromoCodesTable)
    .where(eq(subscriptionPromoCodesTable.id, params.data));
  if (!current) {
    res.status(404).json({ error: "رمز الخصم غير موجود" });
    return;
  }
  const promo = parsed.data;
  const effectiveKind = promo.kind ?? current.kind;
  const effectiveValue = promo.value ?? Number(current.value);
  if (effectiveKind === "percent" && effectiveValue > 100) {
    res.status(400).json({ error: "نسبة الخصم لا يمكن أن تتجاوز ١٠٠٪" });
    return;
  }
  const code = promo.code?.toUpperCase();
  if (code && code !== current.code) {
    const [pendingCheckout] = await db.select({ id: subscriptionCheckoutIntentsTable.id })
      .from(subscriptionCheckoutIntentsTable)
      .where(and(
        eq(subscriptionCheckoutIntentsTable.discountCode, current.code),
        isNull(subscriptionCheckoutIntentsTable.consumedAt),
        gt(subscriptionCheckoutIntentsTable.expiresAt, new Date()),
      )).limit(1);
    if (pendingCheckout) {
      res.status(409).json({ error: "لا يمكن تغيير رمز الخصم قبل إتمام أو انتهاء طلبات الدفع المرتبطة به" });
      return;
    }
  }
  if (code) {
    const [duplicate] = await db.select({ id: subscriptionPromoCodesTable.id })
      .from(subscriptionPromoCodesTable)
      .where(eq(subscriptionPromoCodesTable.code, code))
      .limit(1);
    if (duplicate && duplicate.id !== params.data) {
      res.status(409).json({ error: "رمز الخصم مستخدم بالفعل" });
      return;
    }
  }
  const { value, ...promoRest } = promo;
  const [updated] = await updateRecords(db, subscriptionPromoCodesTable, {
      ...promoRest,
      ...(code ? { code } : {}),
      ...(value !== undefined ? { value: String(value) } : {}),
    }, eq(subscriptionPromoCodesTable.id, params.data));
  if (!updated) {
    res.status(404).json({ error: "رمز الخصم غير موجود" });
    return;
  }
  res.json(updated);
});

router.delete("/promo-codes/:id", requireSuperAdmin, async (req, res) => {
  const parsed = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!parsed.success) {
    res.status(400).json({ error: "معرّف الرمز غير صحيح" });
    return;
  }
  const [promo] = await db.select().from(subscriptionPromoCodesTable)
    .where(eq(subscriptionPromoCodesTable.id, parsed.data));
  if (!promo) {
    res.status(404).json({ error: "رمز الخصم غير موجود" });
    return;
  }
  // Keep the original code available for already-paid but not yet confirmed
  // checkouts; deactivation prevents future uses without stranding buyers.
  const [deactivated] = await updateRecords(db, subscriptionPromoCodesTable, { isActive: false }, eq(subscriptionPromoCodesTable.id, promo.id));
  res.json({ ...deactivated, deactivatedInsteadOfDeleted: true });
});

const FreeAccessGrantBody = z.object({
  duration: z.enum(["unlimited", "fixed"]),
  days: z.number().int().min(1).max(3650).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().min(5).max(500),
}).strict().superRefine((grant, ctx) => {
  const dateMode = grant.startDate !== undefined || grant.endDate !== undefined;
  if (grant.duration === "fixed" && grant.days === undefined && !dateMode) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["days"],
      message: "أدخل عدد الأيام أو تاريخي البداية والنهاية",
    });
  }
  if (dateMode && (!grant.startDate || !grant.endDate)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startDate"], message: "تاريخا البداية والنهاية مطلوبان معاً" });
  }
  for (const date of [grant.startDate, grant.endDate]) {
    if (date) {
      const parsed = new Date(`${date}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startDate"], message: "التاريخ غير صحيح" });
      }
    }
  }
  if (grant.startDate && grant.endDate && grant.endDate < grant.startDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endDate"], message: "تاريخ النهاية قبل البداية" });
  }
  if (grant.duration === "fixed" && grant.days !== undefined && dateMode) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["days"], message: "اختر عدد الأيام أو نطاق التاريخ فقط" });
  }
  if (grant.duration === "unlimited" && grant.days !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["days"],
      message: "لا تُرسل مدة مع الوصول غير المحدود",
    });
  }
  if (grant.duration === "unlimited" && dateMode) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startDate"], message: "الوصول غير المحدود لا يقبل تواريخ" });
  }
});

router.post("/owners/:ownerId/free-access", requireSuperAdmin, async (req, res): Promise<void> => {
  const parsedOwnerId = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_:-]+$/)
    .safeParse(Array.isArray(req.params.ownerId) ? req.params.ownerId[0] : req.params.ownerId);
  const body = FreeAccessGrantBody.safeParse(req.body);
  if (!parsedOwnerId.success || !body.success) {
    res.status(400).json({ error: "تحقّق من حساب المالك ومدة الوصول وسبب المنح" });
    return;
  }

  const ownerId = parsedOwnerId.data;
  const knownOwner = await db.execute<{ owner_id: string }>(sql`
    SELECT owner_id FROM (
      SELECT COALESCE(oal.user_id, ${sqlOwnerId(sql`oa.id`)}) AS owner_id
      FROM owner_applications oa
      LEFT JOIN owner_account_links oal ON oal.owner_application_id = oa.id
      WHERE oa.deleted_at IS NULL
      UNION
      SELECT ${sqlOwnerId(sql`id`)} AS owner_id
      FROM owner_applications WHERE deleted_at IS NULL
      UNION
      SELECT owner_id FROM chalet_submissions
      UNION
      SELECT owner_id FROM service_provider_submissions
      UNION
      SELECT user_id AS owner_id FROM owner_account_links
    ) AS known_owners WHERE owner_id = ${ownerId} LIMIT 1
  `);
  if (knownOwner.rows.length === 0) {
    res.status(404).json({ error: "لم يتم العثور على حساب المالك" });
    return;
  }

  const actorId = String(req.adminStaff?.id ?? req.user?.id ?? "").trim();
  if (!actorId) {
    res.status(403).json({ error: "تعذّر التحقق من هوية المشرف" });
    return;
  }
  const ownerKeys = await subscriptionOwnerKeys(ownerId);
  // Ensure a stable row exists, then serialize grant creation with checkout
  // quoting, finalization, and renewal claim/dispatch on the same owner lock.
  await getOrStartOwnerSubscription(ownerId);
  const [grant] = await db.transaction(async (tx) => {
    await tx.select({ ownerId: ownerSubscriptionsTable.ownerId }).from(ownerSubscriptionsTable)
      .where(inArray(ownerSubscriptionsTable.ownerId, ownerKeys))
      .orderBy(ownerSubscriptionsTable.ownerId)
      .for("update");
    const now = new Date();
    const dateMode = !!body.data.startDate && !!body.data.endDate;
    const expiresAt = body.data.duration === "unlimited" || dateMode
      ? null
      : new Date(now.getTime() + body.data.days! * 86_400_000);
    const [created] = await insertRecords(tx, ownerFreeAccessGrantsTable, {
      ownerId,
      actorId,
      reason: body.data.reason,
      expiresAt,
      startDate: body.data.startDate ?? null,
      endDate: body.data.endDate ?? null,
      createdAt: now,
    });
    const grantActiveNow = dateMode
      ? body.data.startDate! <= saudiCalendarDate(now) && body.data.endDate! >= saudiCalendarDate(now)
      : body.data.duration === "unlimited" || expiresAt! > now;
    if (!grantActiveNow) return [created];
    await tx.update(subscriptionCheckoutIntentsTable)
      .set({
        freeAccessBlockedAt: sql`COALESCE(${subscriptionCheckoutIntentsTable.freeAccessBlockedAt}, ${now})`,
        expiresAt: sql`LEAST(${subscriptionCheckoutIntentsTable.expiresAt}, ${now})`,
      })
      .where(and(
        inArray(subscriptionCheckoutIntentsTable.ownerId, ownerKeys),
        isNull(subscriptionCheckoutIntentsTable.consumedAt),
      ));
    await tx.update(subscriptionAddonCheckoutIntentsTable)
      .set({
        freeAccessBlockedAt: sql`COALESCE(${subscriptionAddonCheckoutIntentsTable.freeAccessBlockedAt}, ${now})`,
        expiresAt: sql`LEAST(${subscriptionAddonCheckoutIntentsTable.expiresAt}, ${now})`,
      })
      .where(and(
        inArray(subscriptionAddonCheckoutIntentsTable.ownerId, ownerKeys),
        isNull(subscriptionAddonCheckoutIntentsTable.consumedAt),
      ));
    const pendingInvoices = await tx.select({ id: subscriptionRenewalInvoicesTable.id })
      .from(subscriptionRenewalInvoicesTable)
      .where(and(
        inArray(subscriptionRenewalInvoicesTable.ownerId, ownerKeys),
        inArray(subscriptionRenewalInvoicesTable.status, ["pending", "processing", "failed"]),
      ))
      .orderBy(subscriptionRenewalInvoicesTable.id)
      .for("update");
    for (const invoice of pendingInvoices) {
      const attempts = await tx.select().from(subscriptionRenewalAttemptsTable)
        .where(eq(subscriptionRenewalAttemptsTable.invoiceId, invoice.id))
        .orderBy(subscriptionRenewalAttemptsTable.attemptNumber)
        .for("update");
      const mayHaveReachedProvider = attempts.some((attempt) =>
        ["processing", "dispatching", "dispatched", "initiated", "reconciling"].includes(attempt.status) ||
        !!attempt.paymentId,
      );
      for (const attempt of attempts) {
        const mayHaveReachedProvider = ["processing", "dispatching", "dispatched", "initiated", "reconciling"]
          .includes(attempt.status) || !!attempt.paymentId;
        await tx.update(subscriptionRenewalAttemptsTable)
          .set({
            status: mayHaveReachedProvider ? "reconciling" : "cancelled",
            lastError: mayHaveReachedProvider
              ? "Free access active; check provider state by payment ID or idempotency key without charging"
              : "Owner has active superadmin free access",
            updatedAt: now,
          })
          .where(eq(subscriptionRenewalAttemptsTable.id, attempt.id));
      }
      await tx.update(subscriptionRenewalInvoicesTable)
        .set({
          status: mayHaveReachedProvider ? "processing" : "cancelled",
          nextAttemptAt: now,
          lastError: "Owner has active superadmin free access",
        })
        .where(eq(subscriptionRenewalInvoicesTable.id, invoice.id));
    }
    await tx.update(ownerSubscriptionsTable)
      .set({ autoRenewEnabled: false })
      .where(inArray(ownerSubscriptionsTable.ownerId, ownerKeys));
    await tx.update(ownerBillingProfilesTable)
      .set({ autoRenewEnabled: false, updatedAt: now })
      .where(inArray(ownerBillingProfilesTable.ownerId, ownerKeys));
    return [created];
  });
  res.status(201).json({
    freeAccess: {
      active: body.data.startDate ? body.data.startDate <= saudiCalendarDate() && body.data.endDate! >= saudiCalendarDate() : true,
      expiresAt: grant.expiresAt,
      startDate: grant.startDate,
      endDate: grant.endDate,
      reason: grant.reason,
      createdAt: grant.createdAt,
    },
  });
});

const AccountDiscountBody = z.object({
  kind: z.enum(["percent", "fixed"]),
  value: z.number().finite().positive(),
  duration: z.enum(["unlimited", "fixed"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().min(5).max(500),
}).strict().superRefine((discount, ctx) => {
  if (discount.kind === "percent" && (discount.value < 1 || discount.value > 99)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message: "النسبة يجب أن تكون من 1 إلى 99" });
  }
  if (discount.kind === "fixed" && !Number.isSafeInteger(discount.value)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message: "المبلغ الثابت يجب أن يكون عدداً صحيحاً بالهللات" });
  }
  const dateMode = discount.startDate !== undefined || discount.endDate !== undefined;
  if (discount.duration === "fixed" && (!discount.startDate || !discount.endDate)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startDate"], message: "تاريخا البداية والنهاية مطلوبان" });
  }
  if (discount.duration === "unlimited" && dateMode) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startDate"], message: "الخصم غير المحدود لا يقبل تواريخ" });
  }
  for (const dateValue of [discount.startDate, discount.endDate]) {
    if (!dateValue) continue;
    const parsed = new Date(`${dateValue}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateValue) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["startDate"], message: "التاريخ غير صحيح" });
    }
  }
  if (discount.startDate && discount.endDate && discount.endDate < discount.startDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endDate"], message: "تاريخ النهاية قبل البداية" });
  }
});

router.post("/owners/:ownerId/discount", requireSuperAdmin, async (req, res): Promise<void> => {
  const parsedOwnerId = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_:-]+$/)
    .safeParse(Array.isArray(req.params.ownerId) ? req.params.ownerId[0] : req.params.ownerId);
  const body = AccountDiscountBody.safeParse(req.body);
  if (!parsedOwnerId.success || !body.success) {
    res.status(400).json({ error: "تحقّق من بيانات الخصم وحساب المالك" });
    return;
  }
  const ownerId = parsedOwnerId.data;
  const knownOwner = await db.execute<{ owner_id: string }>(sql`
    SELECT owner_id FROM (
      SELECT COALESCE(oal.user_id, ${sqlOwnerId(sql`oa.id`)}) AS owner_id
      FROM owner_applications oa
      LEFT JOIN owner_account_links oal ON oal.owner_application_id = oa.id
      WHERE oa.deleted_at IS NULL
      UNION SELECT ${sqlOwnerId(sql`id`)} FROM owner_applications WHERE deleted_at IS NULL
      UNION SELECT owner_id FROM chalet_submissions
      UNION SELECT owner_id FROM service_provider_submissions
      UNION SELECT user_id AS owner_id FROM owner_account_links
    ) AS known_owners WHERE owner_id = ${ownerId} LIMIT 1
  `);
  if (knownOwner.rows.length === 0) {
    res.status(404).json({ error: "لم يتم العثور على حساب المالك" });
    return;
  }
  const actorId = String(req.adminStaff?.id ?? req.user?.id ?? "").trim();
  if (!actorId) {
    res.status(403).json({ error: "تعذّر التحقق من هوية المشرف" });
    return;
  }
  const ownerKeys = await subscriptionOwnerKeys(ownerId);
  await getOrStartOwnerSubscription(ownerId);
  const now = new Date();
  const created = await db.transaction(async (tx) => {
    await tx.select({ ownerId: ownerSubscriptionsTable.ownerId }).from(ownerSubscriptionsTable)
      .where(inArray(ownerSubscriptionsTable.ownerId, ownerKeys))
      .orderBy(ownerSubscriptionsTable.ownerId)
      .for("update");
    const [discount] = await insertRecords(tx, ownerAccountDiscountsTable, {
      ownerId,
      actorId,
      kind: body.data.kind,
      value: String(body.data.value),
      startDate: body.data.duration === "fixed" ? body.data.startDate! : null,
      endDate: body.data.duration === "fixed" ? body.data.endDate! : null,
      reason: body.data.reason,
      createdAt: now,
    });
    const activeNow = (!discount.startDate || discount.startDate <= saudiCalendarDate(now)) &&
      (!discount.endDate || discount.endDate >= saudiCalendarDate(now));
    if (activeNow) {
      const invoices = await tx.select().from(subscriptionRenewalInvoicesTable)
        .where(and(
          inArray(subscriptionRenewalInvoicesTable.ownerId, ownerKeys),
          inArray(subscriptionRenewalInvoicesTable.status, ["pending", "processing", "failed"]),
        ))
        .orderBy(subscriptionRenewalInvoicesTable.id)
        .for("update");
      for (const invoice of invoices) {
        const attempts = await tx.select().from(subscriptionRenewalAttemptsTable)
          .where(eq(subscriptionRenewalAttemptsTable.invoiceId, invoice.id))
          .orderBy(subscriptionRenewalAttemptsTable.attemptNumber)
          .for("update");
        const possiblyDispatched = attempts.some((attempt) =>
          ["processing", "dispatching", "dispatched", "initiated", "reconciling"].includes(attempt.status) ||
          !!attempt.paymentId,
        ) || !!invoice.paymentId;
        if (possiblyDispatched) {
          for (const attempt of attempts) {
            if (attempt.status === "failed" || attempt.status === "cancelled") continue;
            await tx.update(subscriptionRenewalAttemptsTable).set({
              status: "reconciling",
              nextAttemptAt: now,
              updatedAt: now,
              lastError: "Account discount changed; reconcile by payment ID or idempotency key using GET only",
            }).where(eq(subscriptionRenewalAttemptsTable.id, attempt.id));
          }
          await tx.update(subscriptionRenewalInvoicesTable).set({
            status: "processing",
            nextAttemptAt: now,
            lastError: "Account discount changed; reconciling dispatched payment without issuing a new charge",
          }).where(eq(subscriptionRenewalInvoicesTable.id, invoice.id));
        } else {
          await tx.update(subscriptionRenewalInvoicesTable).set({
            status: "cancelled",
            lastError: "Account discount updated; undispatched renewal invoice invalidated",
          }).where(eq(subscriptionRenewalInvoicesTable.id, invoice.id));
        }
      }
    }
    return discount;
  });
  res.status(201).json({
    kind: created.kind,
    value: Number(created.value),
    startDate: created.startDate,
    endDate: created.endDate,
    reason: created.reason,
    active: (!created.startDate || created.startDate <= saudiCalendarDate(now)) &&
      (!created.endDate || created.endDate >= saudiCalendarDate(now)),
  });
});

const ManualGrantBody = z.object({
  plan: z.string().trim().min(1).max(120),
  days: z.number().int().min(1).max(3650).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  reason: z.string().trim().min(5).max(500),
}).superRefine((grant, ctx) => {
  if (grant.days === undefined && grant.expiresAt === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["days"],
      message: "حدد مدة التمديد أو تاريخ انتهاء صريح",
    });
  }
});

/* ── Per-owner "financial & administrative" section switch (properties and services) ── */
router.post("/owners/:ownerId/finance-section", requireSuperAdmin, async (req, res): Promise<void> => {
  const ownerId = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9_:-]+$/).safeParse(req.params.ownerId);
  const body = z.object({ action: z.enum(["enable", "disable", "approve"]) }).strict().safeParse(req.body);
  if (!ownerId.success || !body.success) {
    res.status(400).json({ error: "تحقّق من حساب المالك والإجراء المطلوب" });
    return;
  }
  const known = await db.execute<{ owner_id: string }>(sql`
    SELECT owner_id FROM (
      SELECT ${sqlOwnerId(sql`id`)} AS owner_id FROM owner_applications WHERE deleted_at IS NULL
      UNION SELECT user_id AS owner_id FROM owner_account_links
      UNION SELECT owner_id FROM chalet_submissions
      UNION SELECT owner_id FROM service_provider_submissions
    ) AS known_owners WHERE owner_id = ${ownerId.data} LIMIT 1
  `);
  if (known.rows.length === 0) {
    res.status(404).json({ error: "لم يتم العثور على حساب المالك" });
    return;
  }
  try {
    res.json({ ok: true, financeSection: await changeOwnerFinanceSection(ownerId.data, body.data.action) });
  } catch (error) {
    if (error instanceof FinanceTrialUsedError) {
      res.status(409).json({ error: "استُخدمت التجربة المجانية وانتهت لهذا المالك. استخدم «اعتماد» لتفعيل القسم." });
      return;
    }
    throw error;
  }
});

router.post("/owners/:ownerId/subscription-grant", requireSuperAdmin, async (req, res) => {
  const ownerId = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_:-]+$/)
    .safeParse(Array.isArray(req.params.ownerId) ? req.params.ownerId[0] : req.params.ownerId);
  const parsed = ManualGrantBody.safeParse(req.body);
  if (!ownerId.success || !parsed.success) {
    res.status(400).json({ error: "تحقّق من حساب المالك والمدة أو تاريخ الانتهاء وسبب المنح" });
    return;
  }
  const { plan, days, expiresAt, reason } = parsed.data;
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const newExpiry = expiresAt ? new Date(expiresAt) : new Date(now.getTime() + days! * dayMs);
  if (expiresAt && (newExpiry <= now || newExpiry.getTime() - now.getTime() > 3650 * dayMs)) {
    res.status(400).json({ error: "يجب أن يكون تاريخ الانتهاء في المستقبل وفي حدود عشر سنوات" });
    return;
  }
  const auditDays = Math.max(1, Math.ceil((newExpiry.getTime() - now.getTime()) / dayMs));
  const [configuredPlan] = await db.select({
    slug: subscriptionPlansTable.slug,
    nameAr: subscriptionPlansTable.nameAr,
    features: subscriptionPlansTable.features,
    scope: subscriptionPlansTable.scope,
    chaletLimit: subscriptionPlansTable.chaletLimit,
    serviceLimit: subscriptionPlansTable.serviceLimit,
  })
    .from(subscriptionPlansTable).where(eq(subscriptionPlansTable.slug, plan)).limit(1);
  if (!configuredPlan || isArchivedSubscriptionPlan(configuredPlan)) {
    res.status(400).json({ error: "اختر باقة موجودة في إعدادات الاشتراكات" });
    return;
  }
  if (plan === "trial") {
    res.status(400).json({ error: "تبدأ التجربة المجانية تلقائياً عند قبول وتفعيل أول عقار أو خدمة، ولا يمكن بدء مدتها أو تمديدها كمنحة يدوية. استخدم الصلاحية المجانية المستقلة عند الحاجة." });
    return;
  }
  const ownerResult = await db.execute<{ owner_id: string }>(sql`
    SELECT owner_id FROM (
      SELECT COALESCE(oal.user_id, ${sqlOwnerId(sql`oa.id`)}) AS owner_id
      FROM owner_applications oa
      LEFT JOIN owner_account_links oal ON oal.owner_application_id = oa.id
      WHERE oa.deleted_at IS NULL
      UNION
      SELECT ${sqlOwnerId(sql`id`)} AS owner_id
      FROM owner_applications WHERE deleted_at IS NULL
      UNION
      SELECT owner_id FROM chalet_submissions
      UNION
      SELECT owner_id FROM service_provider_submissions
    ) AS known_owners
    WHERE owner_id = ${ownerId.data}
    LIMIT 1
  `);
  if (ownerResult.rows.length === 0) {
    res.status(404).json({ error: "لم يتم العثور على حساب المالك" });
    return;
  }
  const actorId = String(req.adminStaff?.id ?? req.user?.id ?? "").trim();
  if (!actorId) {
    res.status(403).json({ error: "تعذّر التحقق من هوية المشرف" });
    return;
  }

  const existingSubscription = await getOrStartOwnerSubscription(ownerId.data);
  const grantTerms = configuredPlan ? {
    nameAr: configuredPlan.nameAr,
    features: configuredPlan.features,
    scope: configuredPlan.scope === "property" ? "property" as const : "full" as const,
    chaletLimit: configuredPlan.chaletLimit,
    serviceLimit: configuredPlan.serviceLimit,
  } : null;
  const subscriptionOwnerId = existingSubscription.ownerId;
  await db.transaction(async (tx) => {
    await writeRecords(tx, ownerSubscriptionsTable, {
        ownerId: subscriptionOwnerId,
        plan,
        status: "active",
        paymentStatus: "manual",
        termsSnapshot: grantTerms,
        expiresAt: newExpiry,
      }, { conflict: { action: "update", ...{
        target: ownerSubscriptionsTable.ownerId,
        set: {
          plan,
          status: "active",
          paymentStatus: "manual",
          termsSnapshot: grantTerms,
          expiresAt: expiresAt
            ? newExpiry
            : addSqlDays(sql`GREATEST(COALESCE(${ownerSubscriptionsTable.expiresAt}, NOW()), NOW())`, days),
        },
      } } });
    await tx.insert(subscriptionGrantAuditTable).values({
      ownerId: subscriptionOwnerId,
      actorId,
      plan,
      days: auditDays,
      reason,
    });
  });
  const [subscription] = await db.select().from(ownerSubscriptionsTable)
    .where(eq(ownerSubscriptionsTable.ownerId, subscriptionOwnerId));
  res.json({
    ok: true,
    subscription,
    listingReactivationRequired: false,
    notice: "تم تفعيل الاشتراك. تظهر العقارات والخدمات المفعّلة تلقائياً؛ المعطّلة يدوياً تظل معطّلة.",
  });
});

/* ══════════════════════════════════════════════════════
   Partner Applications (owner / service provider signups)
   ══════════════════════════════════════════════════════ */
router.get("/applications", async (_req, res) => {
  const rows = await db.execute<{
    id: number; full_name: string; business_name: string; business_type: string;
    phone: string; email: string; status: string; docs_status: string; created_at: string;
  }>(
    sql`SELECT id, full_name, business_name, business_type, phone, email, status,
               COALESCE(docs_status, 'pending_docs') as docs_status, created_at
        FROM owner_applications ORDER BY created_at DESC`
  );
  return res.json(rows.rows);
});

/* ══════════════════════════════════════════════════════
   Demo Preview  (Super-Admin only — sandbox with fake data)
   ══════════════════════════════════════════════════════ */
const DEMO_OWNER_ID = "__demo_preview__";

function demoDateStr(today: Date, offsetDays: number): string {
  const d = new Date(today);
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

router.post("/demo-preview", async (req, res) => {
  if (!(req as any).isSuperAdmin) {
    return res.status(403).json({ error: "المشرف العام فقط" });
  }
  const sid = req.cookies?.admin_staff_sid;
  if (!sid) return res.status(401).json({ error: "جلسة الإدارة غير موجودة" });

  const today = new Date();

  /* Always reset demo data so the sandbox is fresh on every click */
  await db.delete(ownerBookingsTable).where(eq(ownerBookingsTable.ownerId, DEMO_OWNER_ID));
  await db.delete(ownerStaffTable).where(eq(ownerStaffTable.ownerId, DEMO_OWNER_ID));
  await db.delete(ownerExpensesTable).where(eq(ownerExpensesTable.ownerId, DEMO_OWNER_ID));
  await db.execute(sql`DELETE FROM customer_notes WHERE owner_id = ${DEMO_OWNER_ID}`);
  await db.delete(chaletSubmissionsTable).where(eq(chaletSubmissionsTable.ownerId, DEMO_OWNER_ID));

  {
    /* ── 1. Demo chalet submission ── */
    const [newSub] = await insertRecords(db, chaletSubmissionsTable, {
      ownerId: DEMO_OWNER_ID,
      nameAr: "شاليه النخيل التجريبي",
      whatsappNumber: "0501234567",
      location: "القصيم - بريدة",
      district: "حي الروضة",
      category: "شاليه",
      descriptionAr: "شاليه تجريبي لاختبار ميزات منصة تكية — البيانات افتراضية ولا تؤثر على أي مستخدم حقيقي",
      pricePerNight: "500",
      priceMorning: "300",
      priceEvening: "350",
      priceFullDay: "600",
      priceWeekday: "450",
      priceWeekend: "600",
      maxGuests: 20,
      bedrooms: 4,
      status: "approved",
      trialEndsAt: new Date(today.getFullYear() + 2, today.getMonth(), today.getDate()),
    }, { returning: { id: chaletSubmissionsTable.id } });
    const subId = newSub.id;

    /* ── 2. Demo bookings — 5 repeat customers with history ── */
    const demoBookings = [
      /* أحمد العتيبي — 3 bookings (VIP repeat customer) */
      { offset: -45, name: "أحمد العتيبي",   phone: "0501111222", period: "full_day", amount: "600", deposit: "200" },
      { offset: -20, name: "أحمد العتيبي",   phone: "0501111222", period: "full_day", amount: "600", deposit: "200" },
      { offset: -3,  name: "أحمد العتيبي",   phone: "0501111222", period: "evening",  amount: "350", deposit: "100" },
      /* فيصل الحربي — 2 bookings */
      { offset: -30, name: "فيصل الحربي",    phone: "0552223333", period: "morning",  amount: "300", deposit: "100" },
      { offset: -8,  name: "فيصل الحربي",    phone: "0552223333", period: "full_day", amount: "600", deposit: "200" },
      /* سلطان الزهراني — 2 bookings */
      { offset: -25, name: "سلطان الزهراني", phone: "0533334444", period: "evening",  amount: "350", deposit: "150" },
      { offset: 4,   name: "سلطان الزهراني", phone: "0533334444", period: "full_day", amount: "600", deposit: "200" },
      /* خالد المطيري — 1 booking */
      { offset: 9,   name: "خالد المطيري",   phone: "0544445555", period: "evening",  amount: "350", deposit: "100" },
      /* نورة القحطاني — 2 bookings */
      { offset: -15, name: "نورة القحطاني",  phone: "0555556666", period: "morning",  amount: "300", deposit: "100" },
      { offset: 15,  name: "نورة القحطاني",  phone: "0555556666", period: "full_day", amount: "600", deposit: "200" },
    ];
    for (const b of demoBookings) {
      await db.insert(ownerBookingsTable).values({
        ownerId: DEMO_OWNER_ID,
        submissionId: subId,
        clientName: b.name,
        clientPhone: b.phone,
        bookingDate: demoDateStr(today, b.offset),
        durationDays: 1,
        period: b.period,
        source: "external",
        revenueAmount: b.amount,
        totalPrice: b.amount,
        depositPaid: b.deposit,
      });
    }

    /* ── 3. Demo staff ── */
    await db.insert(ownerStaffTable).values([
      {
        ownerId: DEMO_OWNER_ID,
        name: "محمد العمري",
        baseSalary: "3000",
        permissions: { dashboardAccess: true, bookingsControl: true, financialAccess: true },
      },
      {
        ownerId: DEMO_OWNER_ID,
        name: "سعد الدوسري",
        baseSalary: "2500",
        permissions: { dashboardAccess: true, bookingsControl: true },
      },
    ]);

    /* ── 4. Demo expenses ── */
    await db.insert(ownerExpensesTable).values([
      { ownerId: DEMO_OWNER_ID, submissionId: subId, category: "صيانة",  dateStr: demoDateStr(today, -18), amount: "850",  notes: "إصلاح مكيف الغرفة الرئيسية" },
      { ownerId: DEMO_OWNER_ID, submissionId: subId, category: "نظافة",  dateStr: demoDateStr(today, -9),  amount: "400",  notes: "تنظيف شامل بعد حجز" },
      { ownerId: DEMO_OWNER_ID, submissionId: subId, category: "كهرباء", dateStr: demoDateStr(today, -4),  amount: "620",  notes: "فاتورة الكهرباء الشهرية" },
    ]);
  }

  /* ── 5. Customer notes (fresh insert — old notes deleted above) ── */
  await db.insert(customerNotesTable).values([
    { ownerId: DEMO_OWNER_ID, clientPhone: "0501111222", notes: "عميل VIP — يفضل الدفع نقداً، يحجز دائماً ليلة الخميس والجمعة. أرسل هدية ترحيبية في آخر زيارة." },
    { ownerId: DEMO_OWNER_ID, clientPhone: "0552223333", notes: "عائلة كبيرة (8 أفراد)، يحتاج غرفة إضافية. تواصل سابق لاستفسار عن خصم الحجز المتكرر." },
    { ownerId: DEMO_OWNER_ID, clientPhone: "0533334444", notes: "يحب الهدوء — لا يريد جيران بجانبه. طلب مرة صواني فطور. يفضل التواصل على واتساب." },
    { ownerId: DEMO_OWNER_ID, clientPhone: "0544445555", notes: "جديد — حجز أول مرة. تابع ما إذا أعجبه الشاليه وابعث له رابط تقييم." },
    { ownerId: DEMO_OWNER_ID, clientPhone: "0555556666", notes: "تحب الديكور الأبيض والنظافة العالية. دائماً تنسّق مسبقاً لترتيب الورود عند الوصول." },
  ]);

  /* ── Set impersonation to demo owner ── */
  await db.execute(
    sql`UPDATE admin_sessions SET impersonated_owner_id = ${DEMO_OWNER_ID} WHERE sid = ${sid}`
  );

  return res.json({ ok: true });
});

/* ══════════════════════════════════════════════════════
   Owner Impersonation — Token-Based Clean Switch
   Super-Admin generates a one-time token → owner gets
   a real separate owner session (no role mixing)
   ══════════════════════════════════════════════════════ */
router.post("/impersonate", async (req, res) => {
  if (!(req as any).isSuperAdmin) {
    return res.status(403).json({ error: "المشرف العام فقط يملك هذه الصلاحية" });
  }
  const ownerId = String(req.body?.ownerId ?? "").trim();
  if (!ownerId) return res.status(400).json({ error: "ownerId مطلوب" });

  /* Determine admin display name */
  const adminLabel =
    (req as any).adminStaff?.name ??
    (req as any).user?.firstName ??
    (req as any).user?.name ??
    "مشرف";

  /* Generate a cryptographically secure one-time token (10-min TTL) */
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  /* Store the admin's Replit user ID so requireAuth can reject stale cookies for other users */
  const createdByReplitId = (req as any).user?.id ?? null;
  await db.insert(ownerTempSessionsTable).values({ token, ownerId, adminLabel, expiresAt, createdByReplitId });

  return res.json({ token });
});

/* ── Audit Log (edit-mode activation) ──────────────── */
router.get(["/audit-log", "/audit-logs"], requireSuperAdmin, async (req, res) => {
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? req.query.page_size ?? req.query.limit ?? 50) || 50));
  const offset = req.query.offset != null
    ? Math.max(0, Number(req.query.offset) || 0)
    : (page - 1) * pageSize;
  const actorId = typeof (req.query.actorId ?? req.query.actor_id) === "string" ? String(req.query.actorId ?? req.query.actor_id) : undefined;
  const action = typeof req.query.action === "string" ? req.query.action : undefined;
  const entity = typeof req.query.entity === "string" ? req.query.entity : undefined;
  const entityId = typeof (req.query.entityId ?? req.query.entity_id) === "string" ? String(req.query.entityId ?? req.query.entity_id) : undefined;
  const method = typeof req.query.method === "string" ? req.query.method.toUpperCase() : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
  const fromValue = req.query.from ?? req.query.fromDate ?? req.query.from_date;
  const toValue = req.query.to ?? req.query.toDate ?? req.query.to_date;
  const from = typeof fromValue === "string" ? new Date(fromValue) : undefined;
  const to = typeof toValue === "string" ? new Date(toValue) : undefined;
  const filters = [
    actorId ? eq(adminAuditLogsTable.actorId, actorId) : undefined,
    action ? eq(adminAuditLogsTable.action, action) : undefined,
    entity ? eq(adminAuditLogsTable.entity, entity) : undefined,
    entityId ? eq(adminAuditLogsTable.entityId, entityId) : undefined,
    method ? eq(adminAuditLogsTable.method, method) : undefined,
    search ? or(
      ilike(adminAuditLogsTable.actorName, `%${search}%`),
      ilike(adminAuditLogsTable.actorId, `%${search}%`),
      ilike(adminAuditLogsTable.action, `%${search}%`),
      ilike(adminAuditLogsTable.entity, `%${search}%`),
      ilike(adminAuditLogsTable.entityId, `%${search}%`),
      ilike(adminAuditLogsTable.path, `%${search}%`),
    ) : undefined,
    from && !Number.isNaN(from.getTime()) ? gt(adminAuditLogsTable.createdAt, from) : undefined,
    to && !Number.isNaN(to.getTime()) ? lt(adminAuditLogsTable.createdAt, to) : undefined,
  ].filter((condition): condition is NonNullable<typeof condition> => condition !== undefined);
  const where = filters.length > 0 ? and(...filters) : undefined;
  const [rows, total] = await Promise.all([
    db.select().from(adminAuditLogsTable)
      .where(where)
      .orderBy(sql`${adminAuditLogsTable.createdAt} DESC`)
      .limit(pageSize)
      .offset(offset),
    db.select({ count: sql<number>`COUNT(*)` }).from(adminAuditLogsTable).where(where),
  ]);
  return res.json({
    rows: rows.map((row) => ({ ...row, entityType: row.entity })),
    items: rows.map((row) => ({ ...row, entityType: row.entity })),
    page,
    pageSize,
    offset,
    total: Number(total[0]?.count ?? 0),
  });
});

router.post("/audit-log", requireSuperAdmin, async (req, res) => {
  const { action, targetOwnerId } = req.body ?? {};
  const parsedAction = z.enum(["ENABLE_EDIT_MODE", "DISABLE_EDIT_MODE"]).safeParse(action);
  if (!parsedAction.success) {
    return res.status(400).json({ error: "نوع العملية غير صحيح" });
  }
  const adminName = (req as any).adminStaff?.name ?? (req as any).user?.name ?? "مجهول";
  const adminId   = (req as any).adminStaff?.id   ?? (req as any).user?.id  ?? null;

  /* Compatibility endpoint for the old edit-mode activation client. The
   * table is managed by the schema/migration, never created per request. */
  await db.insert(adminAuditLogsTable).values({
    actorId: adminId == null ? null : String(adminId).slice(0, 100),
    actorName: String(adminName).slice(0, 255),
    action: parsedAction.data,
    targetOwnerId: targetOwnerId == null ? null : String(targetOwnerId).slice(0, 100),
    metadata: { source: "legacy-audit-endpoint" },
  });

  return res.json({ ok: true, logged: true });
});

router.patch("/applications/:id", async (req, res) => {
  const { status } = req.body ?? {};
  if (!["approved", "rejected", "pending"].includes(String(status))) {
    return res.status(400).json({ error: "الحالة غير صحيحة" });
  }
  await db.execute(
    sql`UPDATE owner_applications SET status = ${String(status)} WHERE id = ${Number(req.params.id)}`
  );
  return res.json({ ok: true });
});

router.patch("/applications/:id/docs", async (req, res) => {
  const { docs_status } = req.body ?? {};
  if (!["pending_docs", "docs_submitted", "verified"].includes(String(docs_status))) {
    return res.status(400).json({ error: "حالة التوثيق غير صحيحة" });
  }
  await db.execute(
    sql`UPDATE owner_applications SET docs_status = ${String(docs_status)} WHERE id = ${Number(req.params.id)}`
  );
  return res.json({ ok: true });
});

/* ══════════════════════════════════════════════════════
   Platform Budget — subscriptions income vs platform expenses → net profit
   ══════════════════════════════════════════════════════ */
router.get("/platform-revenue", requireSuperAdmin, async (_req, res) => {
  // Subscription revenue
  const subRows = await db.execute<{
    plan: string; count: string; plan_price: string;
  }>(sql`
    SELECT os.plan,
           COUNT(*) as count,
           COALESCE(${sqlText(sql`sp.price`)}, '0') as plan_price
    FROM owner_subscriptions os
    LEFT JOIN subscription_plans sp ON sp.slug = os.plan
    WHERE os.payment_status = 'paid'
    GROUP BY os.plan, sp.price
  `);

  const breakdown = subRows.rows.map(r => ({
    plan: r.plan,
    count: Number(r.count),
    planPrice: Number(r.plan_price),
    total: Number(r.count) * Number(r.plan_price),
  }));
  const totalSubscriptionRevenue = breakdown.reduce((s, r) => s + r.total, 0);
  const totalSubCount = breakdown.reduce((s, r) => s + r.count, 0);

  // Platform expenses — stored as owner_expenses with owner_id = '__platform__'
  const expRows = await db.execute<{
    id: number; date_str: string; category: string; custom_category: string;
    amount: string; notes: string;
  }>(sql`
    SELECT id, date_str, category, custom_category, amount, notes
    FROM owner_expenses
    WHERE owner_id = '__platform__'
    ORDER BY date_str DESC
  `);

  const platformExpenses = expRows.rows.map(r => ({
    id: r.id,
    dateStr: r.date_str,
    category: r.custom_category || r.category,
    amount: Number(r.amount),
    notes: r.notes,
  }));
  const totalExpenses = platformExpenses.reduce((s, r) => s + r.amount, 0);
  const netProfit = totalSubscriptionRevenue - totalExpenses;

  const allSubs = await db.execute<{ status: string; count: string }>(sql`
    SELECT status, COUNT(*) as count FROM owner_subscriptions GROUP BY status
  `);

  return res.json({
    totalSubscriptionRevenue,
    totalExpenses,
    netProfit,
    totalSubscriptions: totalSubCount,
    subscriptionBreakdown: breakdown,
    subscriptionsByStatus: allSubs.rows,
    platformExpenses,
  });
});

router.post("/platform-expenses", requireSuperAdmin, async (req, res) => {
  const { dateStr, category, amount, notes } = req.body ?? {};
  if (!dateStr || !category || !amount) {
    return res.status(400).json({ error: "البيانات ناقصة" });
  }
  await db.execute(sql`
    INSERT INTO owner_expenses (owner_id, date_str, category, custom_category, amount, notes)
    VALUES ('__platform__', ${String(dateStr)}, 'other', ${String(category)}, ${Number(amount)}, ${String(notes ?? "")})
  `);
  return res.json({ ok: true });
});

router.delete("/platform-expenses/:id", requireSuperAdmin, async (req, res) => {
  await db.execute(sql`
    DELETE FROM owner_expenses WHERE id = ${Number(req.params.id)} AND owner_id = '__platform__'
  `);
  return res.json({ ok: true });
});

/* ── Admin Analytics ─────────────────────────────────────── */
router.get("/analytics", requireGlobalFinancialsAdmin, async (_req, res) => {
  // Market and account counts may be shown to staff with statistics access.
  const chaletCount = await db.execute<{ count: string }>(sql`SELECT COUNT(*) as count FROM chalets`);
  const serviceCount = await db.execute<{ count: string }>(sql`SELECT COUNT(*) as count FROM service_providers`);

  // Geographic heatmap — bookings by city (top 10)
  const geoData = await db.execute<{ city: string; count: string }>(sql`
    SELECT cs.location AS city, COUNT(b.id) AS count
    FROM owner_bookings b
    JOIN chalet_submissions cs ON cs.id = b.submission_id
    WHERE cs.location IS NOT NULL
    GROUP BY cs.location
    ORDER BY COUNT(b.id) DESC
    LIMIT 10
  `);

  // Account status distribution
  const statusDist = await db.execute<{ status: string; count: string }>(sql`
    SELECT status, COUNT(*) as count FROM owner_subscriptions GROUP BY status
  `);
  const noSubOwners = await db.execute<{ count: string }>(sql`
    SELECT COUNT(DISTINCT cs.owner_id) as count
    FROM chalet_submissions cs
    WHERE cs.owner_id IS NOT NULL
      AND cs.status = 'approved'
      AND cs.owner_id NOT IN (SELECT owner_id FROM owner_subscriptions)
  `);

  const nonFinancialAnalytics = {
    marketDistribution: {
      chalets: Number(chaletCount.rows[0]?.count ?? 0),
      services: Number(serviceCount.rows[0]?.count ?? 0),
    },
    geographicData: geoData.rows.map(r => ({
      city: r.city,
      count: Number(r.count),
    })),
    accountStatus: [
      ...statusDist.rows.map(r => ({ status: r.status, count: Number(r.count) })),
      ...(Number(noSubOwners.rows[0]?.count ?? 0) > 0
        ? [{ status: "no_sub", count: Number(noSubOwners.rows[0]?.count ?? 0) }]
        : []),
    ],
  };
  // A statistics grant (including an old one) must never expose platform-wide
  // subscription revenue or booking revenue, even via a direct API request.
  if (!_req.isSuperAdmin) return res.json(nonFinancialAnalytics);

  const monthlyRev = await db.execute<{ month: string; total: string }>(adminMonthlyRevenueSql());

  /* Booking performance excludes cancelled records and uses the owner's
   * recorded revenue first, falling back to the legacy total_price field. */
  const weeklyBookings = await db.execute<{ period: string; bookings: string; revenue: string }>(adminWeeklyBookingsSql());
  const monthlyBookings = await db.execute<{ period: string; bookings: string; revenue: string }>(adminMonthlyBookingsSql());
  const toSeries = (rows: Array<{ period: string; bookings: string; revenue: string }>) =>
    rows.map((row) => ({
      period: row.period,
      bookings: Number(row.bookings ?? 0),
      revenue: Number(row.revenue ?? 0),
    }));
  const weeklyBookingSeries = toSeries(weeklyBookings.rows);
  const monthlyBookingSeries = toSeries(monthlyBookings.rows);
  const formatWeeklyLabel = (period: string) =>
    new Intl.DateTimeFormat("ar-SA", { day: "numeric", month: "short" }).format(new Date(`${period}T00:00:00Z`));
  const formatMonthlyLabel = (period: string) =>
    new Intl.DateTimeFormat("ar-SA", { month: "short", year: "numeric" }).format(new Date(`${period}-01T00:00:00Z`));

  return res.json({
    ...nonFinancialAnalytics,
    monthlyRevenue: monthlyRev.rows.map(r => ({
      month: r.month,
      total: Number(r.total ?? 0),
    })),
    /* New booking series; monthlyRevenue above remains subscription revenue. */
    weeklyBookings: weeklyBookingSeries,
    monthlyBookings: monthlyBookingSeries,
    weeklyBookingRevenue: weeklyBookingSeries.map(({ period, revenue }) => ({ period, revenue })),
    monthlyBookingRevenue: monthlyBookingSeries.map(({ period, revenue }) => ({ period, revenue })),
    bookingTimeSeries: {
      weekly: weeklyBookingSeries,
      monthly: monthlyBookingSeries,
    },
    weeklyPerformance: weeklyBookingSeries.map((row) => ({
      ...row,
      label: formatWeeklyLabel(row.period),
      grossRevenue: row.revenue,
      collectedRevenue: row.revenue,
    })),
    monthlyPerformance: monthlyBookingSeries.map((row) => ({
      ...row,
      label: formatMonthlyLabel(row.period),
      grossRevenue: row.revenue,
      collectedRevenue: row.revenue,
    })),
  });
});

/* ── Admin: direct-add chalet under owner ──────────────────── */
router.post("/direct-add-chalet", requireSuperAdmin, async (req, res) => {
  const body = z.object({
    ownerId: z.string().min(1),
    nameAr: z.string().min(2, "الاسم مطلوب"),
    location: z.string().min(1, "المدينة مطلوبة"),
    district: z.string().min(1, "الحي مطلوب"),
    whatsappNumber: z.string().min(9, "رقم واتساب غير صحيح"),
    pricePerNight: z.number().min(0),
    descriptionAr: z.string().optional().default(""),
    propertyType: z.string().optional(),
    sections: z.string().optional(),
    bedrooms: z.number().int().min(0).nullable().optional(),
    maxGuests: z.number().int().min(1).nullable().optional(),
    mapsUrl: z.string().optional().nullable(),
    socialLink: z.string().optional().nullable(),
    amenities: z.array(z.string()).optional().default([]),
    photos: z.array(z.string()).optional().default([]),
    videoUrl: z.string().optional().nullable(),
    logoUrl: z.string().optional().nullable(),
    termsAndConditions: z.string().optional().nullable(),
    seasonalDisclaimer: z.boolean().optional().default(true),
    dailyPrices: z.record(z.string(), z.record(z.string(), z.number())).nullable().optional(),
    morningCheckIn: z.string().optional().nullable(),
    morningCheckOut: z.string().optional().nullable(),
    eveningCheckIn: z.string().optional().nullable(),
    eveningCheckOut: z.string().optional().nullable(),
    fullDayCheckIn: z.string().optional().nullable(),
    fullDayCheckOut: z.string().optional().nullable(),
    slotMorning: z.boolean().optional().default(true),
    slotEvening: z.boolean().optional().default(true),
    slotFullDay: z.boolean().optional().default(true),
    priceMorning: z.number().nullable().optional(),
    priceEvening: z.number().nullable().optional(),
    priceFullDay: z.number().nullable().optional(),
  }).safeParse(req.body);

  if (!body.success) {
    return res.status(400).json({ error: "بيانات غير صحيحة", details: body.error.flatten().fieldErrors });
  }

  const data = body.data;

  /* Uniqueness check */
  const [dup] = await db
    .select({ id: chaletSubmissionsTable.id })
    .from(chaletSubmissionsTable)
    .where(
      and(
        sql`lower(${chaletSubmissionsTable.nameAr}) = lower(${data.nameAr})`,
        sql`lower(${chaletSubmissionsTable.location}) = lower(${data.location})`,
        ne(chaletSubmissionsTable.status, "rejected"),
      )
    ).limit(1);
  if (dup) {
    return res.status(409).json({ error: "هذا الاسم مستخدم مسبقاً في هذه المدينة" });
  }

  /* Resolve the most specific owner ID:
   * If admin selected "owner_N", check if that owner has a Replit account
   * (owner_applications.email → users.id). If found, use the Replit user ID
   * so the owner sees the property in their own dashboard without needing
   * impersonation. Fall back to "owner_N" if no Replit account exists. */
  let effectiveOwnerId = data.ownerId;
  if (/^owner_\d+$/.test(data.ownerId)) {
    try {
      const n = parseInt(data.ownerId.replace("owner_", ""), 10);
      const r = await db.execute(
        sql`SELECT u.id FROM owner_applications oa
            JOIN users u ON LOWER(u.email) = LOWER(oa.email)
            WHERE oa.id = ${n}
            LIMIT 1`
      );
      const userId = ((r as any).rows as Array<{ id: string }>)[0]?.id;
      if (userId) effectiveOwnerId = String(userId);
    } catch { /* keep original "owner_N" if lookup fails */ }
  }

  const vals = {
    ownerId: effectiveOwnerId,
    nameAr: data.nameAr,
    location: data.location,
    district: data.district,
    whatsappNumber: data.whatsappNumber,
    descriptionAr: data.descriptionAr || "",
    pricePerNight: String(data.pricePerNight),
    priceMorning: data.priceMorning != null ? String(data.priceMorning) : null,
    priceEvening: data.priceEvening != null ? String(data.priceEvening) : null,
    priceFullDay: data.priceFullDay != null ? String(data.priceFullDay) : null,
    status: "approved" as const,
    amenities: data.amenities ?? [],
    photos: data.photos ?? [],
    videoUrl: data.videoUrl || null,
    logoUrl: data.logoUrl || null,
    propertyType: data.propertyType || null,
    sections: data.sections || null,
    bedrooms: data.bedrooms ?? null,
    maxGuests: data.maxGuests ?? null,
    mapsUrl: data.mapsUrl || null,
    socialLink: data.socialLink || null,
    termsAndConditions: data.termsAndConditions || null,
    seasonalDisclaimer: data.seasonalDisclaimer ?? true,
    dailyPrices: data.dailyPrices ?? null,
    slotMorning: data.slotMorning ?? true,
    slotEvening: data.slotEvening ?? true,
    slotFullDay: data.slotFullDay ?? true,
    morningCheckIn: data.morningCheckIn || null,
    morningCheckOut: data.morningCheckOut || null,
    eveningCheckIn: data.eveningCheckIn || null,
    eveningCheckOut: data.eveningCheckOut || null,
    fullDayCheckIn: data.fullDayCheckIn || null,
    fullDayCheckOut: data.fullDayCheckOut || null,
  };

  const submission = await db.transaction(async (tx) => {
  /* Create submission (already approved) */
  const activated = effectiveOwnerId ? await activateOwnerTrial(effectiveOwnerId, tx) : null;
  const [submission] = await insertRecords(tx, chaletSubmissionsTable, { ...vals, trialEndsAt: activated?.plan === "trial" ? activated.expiresAt : null }, { returning: { id: chaletSubmissionsTable.id } });

  /* Auto-create active chalet record */
  await writeRecords(tx, chaletsTable, {
    submissionId: submission.id,
    ownerId: effectiveOwnerId,
    nameAr: vals.nameAr,
    descriptionAr: vals.descriptionAr,
    location: vals.location,
    district: vals.district ?? undefined,
    pricePerNight: vals.pricePerNight,
    priceMorning: vals.priceMorning ?? undefined,
    priceEvening: vals.priceEvening ?? undefined,
    priceFullDay: vals.priceFullDay ?? undefined,
    whatsappNumber: vals.whatsappNumber,
    amenities: vals.amenities,
    photos: vals.photos,
    videoUrl: vals.videoUrl ?? undefined,
    logoUrl: vals.logoUrl ?? null,
    propertyType: vals.propertyType ?? undefined,
    sections: vals.sections ?? undefined,
    bedrooms: vals.bedrooms,
    maxGuests: vals.maxGuests,
    mapsUrl: vals.mapsUrl ?? undefined,
    socialLink: vals.socialLink,
    termsAndConditions: vals.termsAndConditions,
    seasonalDisclaimer: vals.seasonalDisclaimer,
    dailyPrices: vals.dailyPrices,
    slotMorning: vals.slotMorning,
    slotEvening: vals.slotEvening,
    slotFullDay: vals.slotFullDay,
    morningCheckIn: vals.morningCheckIn,
    morningCheckOut: vals.morningCheckOut,
    eveningCheckIn: vals.eveningCheckIn,
    eveningCheckOut: vals.eveningCheckOut,
    fullDayCheckIn: vals.fullDayCheckIn,
    fullDayCheckOut: vals.fullDayCheckOut,
    isVerified: false,
  }, { conflict: { action: "ignore" } });

  return submission;
  });
  return res.status(201).json({ ok: true, submissionId: submission.id });
});

/* ── Admin: direct-add service provider under owner ──────── */
router.post("/direct-add-service", requireSuperAdmin, async (req, res) => {
  const body = z.object({
    ownerId: z.string().min(1),
    businessName: z.string().min(2, "الاسم مطلوب"),
    category: z.string().min(1, "الفئة مطلوبة"),
    city: z.string().min(1, "المدينة مطلوبة"),
    whatsappNumber: z.string().min(9, "رقم واتساب غير صحيح"),
    descriptionAr: z.string().optional().default(""),
    yearsOfExperience: z.number().int().min(0).optional(),
    requiresInsurance: z.boolean().optional().default(false),
    insuranceAmount: z.union([z.string(), z.number()]).transform((value) => String(value)).optional().nullable(),
    coverageTags: z.array(z.string()).optional().default([]),
    customFeatureTags: z.array(z.string()).optional().default([]),
    logoUrl: z.string().optional().nullable(),
    galleryPhotos: z.array(z.string()).min(3, "يجب إضافة ٣ صور على الأقل للمعرض"),
    videoUrl: z.string().optional().nullable(),
  }).safeParse(req.body);

  if (!body.success) {
    return res.status(400).json({ error: "بيانات غير صحيحة", details: body.error.flatten().fieldErrors });
  }

  const data = body.data;
  const normalizedInsuranceAmount = data.insuranceAmount?.trim() ?? "";
  const insuranceAmountNumber = Number(normalizedInsuranceAmount);
  if (data.requiresInsurance && (!normalizedInsuranceAmount || !Number.isFinite(insuranceAmountNumber) || insuranceAmountNumber <= 0)) {
    return res.status(400).json({
      error: "بيانات التأمين غير صحيحة",
      details: { insuranceAmount: ["قيمة التأمين مطلوبة ويجب أن تكون أكبر من صفر"] },
    });
  }

  /* Add manually entered coverage cities to the searchable city catalog. */
  for (const coverageCity of [...new Set(data.coverageTags.map(city => city.trim()).filter(Boolean))]) {
    const [existingCity] = await db
      .select({ id: citiesCatalogTable.id })
      .from(citiesCatalogTable)
      .where(sql`LOWER(${citiesCatalogTable.name}) = LOWER(${coverageCity})`)
      .limit(1);
    if (!existingCity) await db.insert(citiesCatalogTable).values({ name: coverageCity });
  }

  /* Uniqueness check */
  const [dup] = await db
    .select({ id: serviceProviderSubmissionsTable.id })
    .from(serviceProviderSubmissionsTable)
    .where(
      and(
        sql`lower(${serviceProviderSubmissionsTable.businessName}) = lower(${data.businessName})`,
        sql`lower(${serviceProviderSubmissionsTable.city}) = lower(${data.city})`,
        ne(serviceProviderSubmissionsTable.status, "rejected"),
      )
    ).limit(1);
  if (dup) {
    return res.status(409).json({ error: "هذا الاسم مستخدم مسبقاً في هذه المدينة" });
  }

  const svcVals = {
    ownerId: data.ownerId,
    businessName: data.businessName,
    category: data.category,
    city: data.city,
    whatsappNumber: data.whatsappNumber,
    descriptionAr: data.descriptionAr || null,
    yearsOfExperience: data.yearsOfExperience ?? null,
    requiresInsurance: data.requiresInsurance,
    insuranceAmount: data.requiresInsurance ? insuranceAmountNumber.toFixed(2) : null,
    coverageTags: data.coverageTags ?? [],
    customFeatureTags: data.customFeatureTags ?? [],
    logoUrl: data.logoUrl || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 160'%3E%3Crect width='160' height='160' rx='32' fill='%231e293b'/%3E%3Ccircle cx='80' cy='80' r='48' fill='%23f59e0b' opacity='.18'/%3E%3Cpath d='M48 98V72l32-22 32 22v26l-32 18-32-18Zm32-27 22 15v-9L80 62 58 77v9l22-15Z' fill='%23fbbf24'/%3E%3C/svg%3E",
    galleryPhotos: data.galleryPhotos ?? [],
    videoUrl: data.videoUrl || null,
  };

  const submission = await db.transaction(async (tx) => {
    /* Create submission (already approved) */
    const [createdSubmission] = await insertRecords(tx, serviceProviderSubmissionsTable, { ...svcVals, status: "approved" }, { returning: { id: serviceProviderSubmissionsTable.id } });

    /* Auto-create active service provider record */
    await tx.insert(serviceProvidersTable).values({
      ...svcVals,
      submissionId: createdSubmission.id,
      isActive: true,
    });

    if (svcVals.ownerId) await activateOwnerTrial(svcVals.ownerId, tx);
    return createdSubmission;
  });

  return res.status(201).json({ ok: true, submissionId: submission.id });
});

/* ── GET /admin/wa-subscribers — WhatsApp news subscribers list ── */
/* ── Section Guides ─────────────────────────────────────────── */
router.get("/section-guides", requirePlatformSettingsAdmin, async (_req, res) => {
  try {
    const rows = await db.select().from(sectionGuidesTable).orderBy(sectionGuidesTable.sectionKey, sectionGuidesTable.id);
    return res.json(rows);
  } catch (err) {
    console.error("[GET /admin/section-guides]", err);
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

router.post("/section-guides", requirePlatformSettingsAdmin, async (req, res) => {
  try {
    const { sectionKey, title, videoUrl } = req.body as { sectionKey: string; title: string; videoUrl: string };
    if (!sectionKey || !title || !videoUrl) return res.status(400).json({ error: "بيانات ناقصة" });
    const [row] = await insertRecords(db, sectionGuidesTable, { sectionKey, title, videoUrl });
    return res.json(row);
  } catch (err) {
    console.error("[POST /admin/section-guides]", err);
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

router.put("/section-guides/:id", requirePlatformSettingsAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [previous] = await db.select().from(sectionGuidesTable).where(eq(sectionGuidesTable.id, id));
    const { title, videoUrl } = req.body as { title?: string; videoUrl?: string };
    const [row] = await updateRecords(db, sectionGuidesTable, { ...(title !== undefined && { title }), ...(videoUrl !== undefined && { videoUrl }) }, eq(sectionGuidesTable.id, id));
    if (!row) return res.status(404).json({ error: "غير موجود" });
    if (previous) await cleanupDetachedMedia(previous, row);
    return res.json(row);
  } catch (err) {
    console.error("[PUT /admin/section-guides]", err);
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

router.delete("/section-guides/:id", requirePlatformSettingsAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [previous] = await deleteRecords(db, sectionGuidesTable, eq(sectionGuidesTable.id, id));
    if (previous) await cleanupDetachedMedia(previous);
    return res.json({ ok: true });
  } catch (err) {
    console.error("[DELETE /admin/section-guides]", err);
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

router.get("/wa-subscribers", async (_req, res) => {
  try {
    const result = await db.execute(sql`
      SELECT
        oa.id,
        oa.full_name,
        oa.email,
        oa.whatsapp_news_subscribe,
        oa.whatsapp_subscribed_at,
        oa.created_at,
        COALESCE(
          (SELECT cs.whatsapp_number FROM chalet_submissions cs
           WHERE cs.owner_id = oa.email
             AND cs.whatsapp_number IS NOT NULL AND cs.whatsapp_number != ''
           ORDER BY cs.created_at DESC LIMIT 1),
          oa.phone
        ) AS whatsapp_number,
        COALESCE(
          (SELECT cs.name_ar FROM chalet_submissions cs
           WHERE cs.owner_id = oa.email
           ORDER BY cs.created_at DESC LIMIT 1),
          oa.full_name
        ) AS chalet_name
      FROM owner_applications oa
      WHERE oa.whatsapp_subscribed_at IS NOT NULL
         OR oa.whatsapp_news_subscribe = true
      ORDER BY
        oa.whatsapp_news_subscribe DESC,
        COALESCE(oa.whatsapp_subscribed_at, oa.created_at) DESC
    `);
    return res.json((result as any).rows ?? []);
  } catch (err) {
    console.error("[GET /admin/wa-subscribers]", err);
    return res.status(500).json({ error: "حدث خطأ" });
  }
});

export default router;
