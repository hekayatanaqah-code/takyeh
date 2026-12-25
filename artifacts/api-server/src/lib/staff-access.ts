import type { NextFunction, Request, Response } from "express";
import { and, eq, gt, inArray, or } from "drizzle-orm";
import {
  db,
  chaletSubmissionsTable,
  chaletsTable,
  ownerAccountLinksTable,
  ownerBookingsTable,
  ownerStaffTable,
  staffSessionsTable,
} from "@workspace/db";
import { ownerVerificationForIdentity } from "./owner-verification";
import { ownerFinanceSection } from "./finance-section";
import { staffRouteAccess } from "./staff-access-rules";

/** The live employee behind the staff_sid cookie, bound to exactly one owner. */
export async function resolveStaffSession(req: Request) {
  const sid = req.cookies?.staff_sid;
  if (typeof sid !== "string" || !sid) return null;
  const [row] = await db.select({ staff: ownerStaffTable, sessionOwnerId: staffSessionsTable.ownerId })
    .from(staffSessionsTable)
    .innerJoin(ownerStaffTable, eq(ownerStaffTable.id, staffSessionsTable.staffId))
    .where(and(eq(staffSessionsTable.sid, sid), gt(staffSessionsTable.expire, new Date())))
    .limit(1);
  if (!row?.staff.isActive || !row.staff.passwordHash || row.staff.ownerId !== row.sessionOwnerId) return null;
  if ((await ownerVerificationForIdentity(row.staff.ownerId))?.deleted_at) return null;
  return { ...row.staff, permissions: (row.staff.permissions ?? {}) as Partial<Record<string, boolean>> };
}

/** The owner's own identity aliases, from durable account links only (never e-mail). */
export async function staffOwnerIds(ownerId: string): Promise<string[]> {
  const application = /^owner_(\d+)$/.exec(ownerId);
  const links = await db.select().from(ownerAccountLinksTable).where(application
    ? eq(ownerAccountLinksTable.ownerApplicationId, Number(application[1]))
    : eq(ownerAccountLinksTable.userId, ownerId));
  return [...new Set([ownerId, ...links.map(link => application ? link.userId : `owner_${link.ownerApplicationId}`)])];
}

/** Every chalet, request or booking named by the call must belong to the employee's owner. */
async function namesOnlyOwnRecords(req: Request, ownerIds: string[]) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const fromPath = (pattern: RegExp) => pattern.exec(req.path)?.[1];
  const given = (...values: unknown[]) => values.filter(value => value !== undefined && value !== null && value !== "");
  const checks: Array<[unknown[], (id: number) => Promise<unknown[]>]> = [
    [given(fromPath(/^\/chalets\/(\d+)/), body.chaletId, req.query.chaletId), id =>
      db.select({ id: chaletsTable.id }).from(chaletsTable)
        .leftJoin(chaletSubmissionsTable, eq(chaletSubmissionsTable.id, chaletsTable.submissionId))
        .where(and(eq(chaletsTable.id, id), or(inArray(chaletSubmissionsTable.ownerId, ownerIds), inArray(chaletsTable.ownerId, ownerIds))))],
    [given(fromPath(/^\/(?:submissions|submission-addons)\/(\d+)/), body.submissionId, req.query.submissionId), id =>
      db.select({ id: chaletSubmissionsTable.id }).from(chaletSubmissionsTable)
        .where(and(eq(chaletSubmissionsTable.id, id), inArray(chaletSubmissionsTable.ownerId, ownerIds)))],
    [given(fromPath(/^\/bookings\/(\d+)/), body.bookingId), id =>
      db.select({ id: ownerBookingsTable.id }).from(ownerBookingsTable)
        .where(and(eq(ownerBookingsTable.id, id), inArray(ownerBookingsTable.ownerId, ownerIds)))],
  ];
  for (const [values, find] of checks) {
    for (const value of values) {
      const id = Number(value);
      if (!Number.isSafeInteger(id) || id <= 0 || !(await find(id)).length) return false;
    }
  }
  return true;
}

/**
 * Runs before the owner's authentication on the owner router only. It never
 * replaces an owner session; without one, a valid employee acts for their owner
 * on the listed routes and is refused everywhere else.
 */
export async function ownerStaffGate(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.cookies?.staff_sid || req.isAuthenticated() || req.cookies?.owner_temp_session) return next();
    const staff = await resolveStaffSession(req);
    if (!staff) return next();
    const access = staffRouteAccess(req.method, req.path, staff.permissions,
      Object.keys((req.body ?? {}) as object));
    const refuse = (error: string) => { res.status(403).json({ error, staffForbidden: true }); };
    if (!access.allowed) return refuse("هذا الإجراء غير متاح ضمن صلاحياتك. تواصل مع صاحب الحساب");
    if (access.financeOnly && !(await ownerFinanceSection(staff.ownerId)).visible) {
      return refuse("قسم الشؤون المالية والإدارية غير مفعّل لهذا الحساب");
    }
    if (!await namesOnlyOwnRecords(req, await staffOwnerIds(staff.ownerId))) return refuse("غير مصرح");
    req.user = { id: staff.ownerId, isStaff: true } as unknown as Express.User;
    (req as any).staffMember = staff;
    next();
  } catch (error) {
    next(error);
  }
}
