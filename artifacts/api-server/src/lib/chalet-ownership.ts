import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { db, chaletSubmissionsTable, chaletsTable } from "@workspace/db";

/* A property belongs to whoever owns its registration; the chalet's own
 * owner column only counts for legacy rows that have no registration. */
const ownedBy = (ownerIds: string[]) => or(
  inArray(chaletSubmissionsTable.ownerId, ownerIds),
  and(isNull(chaletsTable.submissionId), inArray(chaletsTable.ownerId, ownerIds)),
);

export async function ownedChaletIds(ownerIds: string[]): Promise<number[]> {
  const rows = await db.select({ id: chaletsTable.id }).from(chaletsTable)
    .leftJoin(chaletSubmissionsTable, eq(chaletSubmissionsTable.id, chaletsTable.submissionId))
    .where(ownedBy(ownerIds));
  return rows.map(row => row.id);
}

export async function chaletOwnership(chaletId: number, ownerIds: string[]): Promise<"owned" | "foreign" | "missing"> {
  if (!Number.isSafeInteger(chaletId) || chaletId <= 0 || chaletId > 2147483647) return "missing";
  const [row] = await db.select({ id: chaletsTable.id }).from(chaletsTable).where(eq(chaletsTable.id, chaletId)).limit(1);
  if (!row) return "missing";
  const [owned] = await db.select({ id: chaletsTable.id }).from(chaletsTable)
    .leftJoin(chaletSubmissionsTable, eq(chaletSubmissionsTable.id, chaletsTable.submissionId))
    .where(and(eq(chaletsTable.id, chaletId), ownedBy(ownerIds))).limit(1);
  return owned ? "owned" : "foreign";
}
