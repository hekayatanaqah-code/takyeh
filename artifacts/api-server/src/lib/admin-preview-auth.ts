import type { Request } from "express";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminSessionsTable, adminStaffTable, type AdminStaffPermissions } from "@workspace/db/schema";

const PREVIEW_PERMISSIONS: Array<keyof AdminStaffPermissions> = [
  "userManagement",
  "serviceListings",
  "chaletApprovals",
];

/**
 * Checks whether the current request belongs to an authenticated super admin or
 * permitted admin staff member who may preview unapproved/inactive listings.
 * Never weakens public visibility for anonymous or regular owner visitors.
 */
export async function isAdminPreviewRequest(req: Request): Promise<boolean> {
  const adminId = process.env.ADMIN_USER_ID;
  if (req.isAuthenticated?.() && adminId && req.user?.id === adminId) {
    return true;
  }

  const sid = req.cookies?.admin_staff_sid;
  if (!sid || typeof sid !== "string") return false;

  const [session] = await db
    .select({ adminStaffId: adminSessionsTable.adminStaffId })
    .from(adminSessionsTable)
    .where(and(eq(adminSessionsTable.sid, sid), gt(adminSessionsTable.expire, new Date())))
    .limit(1);
  if (!session) return false;

  const [member] = await db
    .select({
      isActive: adminStaffTable.isActive,
      isSuperAdmin: adminStaffTable.isSuperAdmin,
      permissions: adminStaffTable.permissions,
    })
    .from(adminStaffTable)
    .where(eq(adminStaffTable.id, session.adminStaffId))
    .limit(1);

  if (!member?.isActive) return false;
  if (member.isSuperAdmin) return true;

  const perms = member.permissions as AdminStaffPermissions | null | undefined;
  return PREVIEW_PERMISSIONS.some((key) => perms?.[key] === true);
}
