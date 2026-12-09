import { sql } from "drizzle-orm";
import { db } from "@workspace/db";

export interface InventoryOwnerProfile {
  name: string | null;
  phone: string | null;
  email: string | null;
}

/** Administrative display only: use durable identity links, never email matching. */
export async function inventoryOwnerProfiles(): Promise<Map<string, InventoryOwnerProfile>> {
  const result = await db.execute<{
    id: number;
    full_name: string | null;
    phone: string | null;
    email: string | null;
    user_id: string | null;
  }>(
    sql`SELECT oa.id, oa.full_name, oa.phone, oa.email, oal.user_id
        FROM owner_applications oa
        LEFT JOIN owner_account_links oal ON oal.owner_application_id = oa.id`,
  );
  const profiles = new Map<string, InventoryOwnerProfile>();
  for (const row of result.rows) {
    const profile: InventoryOwnerProfile = {
      name: row.full_name?.trim() || null,
      phone: row.phone?.trim() || null,
      email: row.email?.trim() || null,
    };
    if (!profile.name && !profile.phone && !profile.email) continue;
    profiles.set(`owner_${row.id}`, profile);
    if (row.user_id) profiles.set(row.user_id, profile);
  }
  return profiles;
}

/** Administrative display only: use durable identity links, never email matching. */
export async function inventoryOwnerNames(): Promise<Map<string, string>> {
  const profiles = await inventoryOwnerProfiles();
  const names = new Map<string, string>();
  for (const [key, profile] of profiles) {
    if (profile.name) names.set(key, profile.name);
  }
  return names;
}