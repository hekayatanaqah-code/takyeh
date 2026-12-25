import { writeRecords } from "@workspace/db/mutations";
import { db } from "@workspace/db";
import { lockResource } from "@workspace/db/transaction-lock";
import {
  chaletSubmissionsTable,
  ownerSubscriptionsTable,
  serviceProviderSubmissionsTable,
  siteSettingsTable,
} from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";
import { subscriptionOwnerKeys } from "./subscription-access";
import {
  applyFinanceSectionAction,
  resolveFinanceSection,
  type FinanceSection,
  type FinanceSectionAction,
  type FinanceSectionRecord,
} from "./finance-section-rules";

/* Stored in site_settings so no database schema change is needed. */
export const FINANCE_SECTION_KEY_PREFIX = "owner_finance_section";
const RECORD_PREFIX = `${FINANCE_SECTION_KEY_PREFIX}:`;
const CUTOFF_KEY = `${FINANCE_SECTION_KEY_PREFIX}_default_off_since`;

/** Accounts that already existed when this first ran keep their section. */
export async function financeSectionDefaultOffSince(): Promise<Date> {
  const read = () => db.select({ value: siteSettingsTable.value }).from(siteSettingsTable)
    .where(eq(siteSettingsTable.key, CUTOFF_KEY)).limit(1);
  let [row] = await read();
  if (!row) {
    await writeRecords(db, siteSettingsTable, { key: CUTOFF_KEY, value: new Date().toISOString() },
      { conflict: { action: "ignore", target: siteSettingsTable.key } });
    [row] = await read();
  }
  return new Date(row!.value);
}

type StoredRecord = FinanceSectionRecord & { updatedAt: string };

function parseRecord(value: string): StoredRecord | null {
  try {
    const parsed = JSON.parse(value);
    return typeof parsed?.enabled === "boolean" ? parsed as StoredRecord : null;
  } catch {
    return null;
  }
}

/** Earliest trace of each owner identity, used only when no explicit choice is stored. */
async function earliestOwnerActivity(keys: string[]) {
  const earliest = new Map<string, number>();
  const note = (ownerId: string | null, value: Date | string | null) => {
    if (!ownerId || !value) return;
    const time = new Date(value).getTime();
    if (Number.isFinite(time) && time < (earliest.get(ownerId) ?? Infinity)) earliest.set(ownerId, time);
  };
  const applicationIds = keys.flatMap(key => /^owner_(\d+)$/.exec(key)?.[1] ?? []).map(Number);
  const [chalets, services, subscriptions, applications] = await Promise.all([
    db.select({ ownerId: chaletSubmissionsTable.ownerId, createdAt: chaletSubmissionsTable.createdAt })
      .from(chaletSubmissionsTable).where(inArray(chaletSubmissionsTable.ownerId, keys)),
    db.select({ ownerId: serviceProviderSubmissionsTable.ownerId, createdAt: serviceProviderSubmissionsTable.createdAt })
      .from(serviceProviderSubmissionsTable).where(inArray(serviceProviderSubmissionsTable.ownerId, keys)),
    db.select({ ownerId: ownerSubscriptionsTable.ownerId, createdAt: ownerSubscriptionsTable.createdAt })
      .from(ownerSubscriptionsTable).where(inArray(ownerSubscriptionsTable.ownerId, keys)),
    applicationIds.length
      ? db.execute<{ id: number; created_at: string }>(sql`SELECT id, created_at FROM owner_applications
          WHERE id IN (${sql.join(applicationIds.map(id => sql`${id}`), sql`, `)})`)
      : Promise.resolve({ rows: [] as Array<{ id: number; created_at: string }> }),
  ]);
  for (const row of [...chalets, ...services, ...subscriptions]) note(row.ownerId, row.createdAt);
  for (const row of applications.rows) note(`owner_${row.id}`, row.created_at);
  return earliest;
}

/** One rule for the owner API and the admin table. `groups`: ownerId -> all identity aliases. */
export async function financeSectionsForOwners(groups: Map<string, string[]>, now = new Date()) {
  const result = new Map<string, FinanceSection>();
  if (!groups.size) return result;
  const cutoff = await financeSectionDefaultOffSince();
  const rows = await db.select().from(siteSettingsTable).where(like(siteSettingsTable.key, `${RECORD_PREFIX}%`));
  const stored = new Map(rows.map(row => [row.key.slice(RECORD_PREFIX.length), parseRecord(row.value)]));
  const records = new Map<string, StoredRecord | null>();
  for (const [ownerId, keys] of groups) {
    const matches = keys.flatMap(key => stored.get(key) ?? []);
    records.set(ownerId, matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null);
  }
  const unset = [...groups].filter(([ownerId]) => !records.get(ownerId)).flatMap(([, keys]) => keys);
  const activity = unset.length ? await earliestOwnerActivity(unset) : new Map<string, number>();
  for (const [ownerId, keys] of groups) {
    const first = Math.min(...keys.map(key => activity.get(key) ?? Infinity));
    result.set(ownerId, resolveFinanceSection(records.get(ownerId) ?? null, !(first < cutoff.getTime()), now));
  }
  return result;
}

export async function ownerFinanceSection(ownerId: string): Promise<FinanceSection> {
  const keys = await subscriptionOwnerKeys(ownerId);
  return (await financeSectionsForOwners(new Map([[ownerId, keys]]))).get(ownerId)!;
}

export class FinanceTrialUsedError extends Error {}

export async function changeOwnerFinanceSection(ownerId: string, action: FinanceSectionAction) {
  const keys = [...await subscriptionOwnerKeys(ownerId)].sort();
  await db.transaction(async (tx) => {
    // Same owner lock as subscriptions, so two clicks cannot start two trials.
    await lockResource(tx, 731205, keys[0]!);
    const rows = await tx.select().from(siteSettingsTable)
      .where(inArray(siteSettingsTable.key, keys.map(key => `${RECORD_PREFIX}${key}`)));
    const current = rows.flatMap(row => parseRecord(row.value) ?? [])
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
    const now = new Date();
    const next = applyFinanceSectionAction(current, action, now);
    if (!next) throw new FinanceTrialUsedError();
    const value = JSON.stringify({ ...next, updatedAt: now.toISOString() });
    // Written to every alias so a later account link never loses the choice.
    for (const key of keys) {
      await writeRecords(tx, siteSettingsTable, { key: `${RECORD_PREFIX}${key}`, value, updatedAt: now },
        { conflict: { action: "update", target: siteSettingsTable.key, set: { value, updatedAt: now } } });
    }
  });
  return ownerFinanceSection(ownerId);
}
