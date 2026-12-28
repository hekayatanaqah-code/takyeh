import { and, eq, inArray } from "drizzle-orm";
import { db, serviceAppointmentsTable, serviceProvidersTable, siteSettingsTable } from "@workspace/db";
import { writeRecords } from "@workspace/db/mutations";
import { getServiceProviderCancellationPolicy, type CancellationPolicyData } from "./cancellation-policy";

/** The wording a customer signed; later activity edits must never change it. */
export interface ServiceContractSnapshot extends CancellationPolicyData {
  contractText: string | null;
  includeElectronicSignature: boolean;
}

const enabledKey = (providerId: number) => `service_contract_terms_enabled:provider:${providerId}`;
const snapshotKey = (appointmentId: number) => `service_contract_snapshot:appointment:${appointmentId}`;

/** Until the owner uses the switch, saved wording counts as switched on. */
export async function getServiceTermsEnabled(providers: Array<{ id: number; contractText: string | null }>) {
  const rows = providers.length ? await db.select().from(siteSettingsTable)
    .where(inArray(siteSettingsTable.key, providers.map(provider => enabledKey(provider.id)))) : [];
  const stored = new Map(rows.map(row => [row.key, row.value === "true"]));
  return new Map(providers.map(provider => [provider.id, stored.get(enabledKey(provider.id)) ?? !!provider.contractText?.trim()]));
}

export async function saveServiceTermsEnabled(providerId: number, enabled: boolean) {
  const value = String(enabled);
  await writeRecords(db, siteSettingsTable, { key: enabledKey(providerId), value, updatedAt: new Date() },
    { conflict: { action: "update", target: siteSettingsTable.key, set: { value, updatedAt: new Date() } } });
}

/** What the activity currently puts into a contract that is not signed yet. */
export async function currentServiceContract(providerId: number): Promise<ServiceContractSnapshot> {
  const [provider] = await db.select().from(serviceProvidersTable).where(eq(serviceProvidersTable.id, providerId)).limit(1);
  if (!provider) throw new Error("Service provider not found");
  const enabled = (await getServiceTermsEnabled([provider])).get(providerId);
  return {
    ...await getServiceProviderCancellationPolicy(providerId, provider.submissionId),
    contractText: enabled && provider.contractText?.trim() ? provider.contractText : null,
    includeElectronicSignature: provider.includeElectronicSignature,
  };
}

export async function saveServiceContractSnapshot(
  appointmentId: number, snapshot: ServiceContractSnapshot, executor: Pick<typeof db, "insert"> = db,
) {
  const value = JSON.stringify(snapshot);
  await writeRecords(executor as typeof db, siteSettingsTable, { key: snapshotKey(appointmentId), value, updatedAt: new Date() },
    { conflict: { action: "update", target: siteSettingsTable.key, set: { value, updatedAt: new Date() } } });
}

/**
 * Contracts signed before wording was stored still read the live activity, so
 * this must run before anything changes that activity. Existing copies are kept.
 */
export async function freezeSignedServiceContracts(providerId: number) {
  const signed = await db.select({ id: serviceAppointmentsTable.id }).from(serviceAppointmentsTable)
    .where(and(eq(serviceAppointmentsTable.providerId, providerId), eq(serviceAppointmentsTable.contractSigned, true)));
  if (!signed.length) return;
  const stored = new Set((await db.select({ key: siteSettingsTable.key }).from(siteSettingsTable)
    .where(inArray(siteSettingsTable.key, signed.map(row => snapshotKey(row.id))))).map(row => row.key));
  const missing = signed.filter(row => !stored.has(snapshotKey(row.id)));
  if (!missing.length) return;
  const value = JSON.stringify(await currentServiceContract(providerId));
  for (const row of missing) {
    await writeRecords(db, siteSettingsTable, { key: snapshotKey(row.id), value, updatedAt: new Date() },
      { conflict: { action: "ignore", target: siteSettingsTable.key } });
  }
}

export async function signedServiceContract(providerId: number, appointmentId: number): Promise<ServiceContractSnapshot> {
  await freezeSignedServiceContracts(providerId);
  const [row] = await db.select().from(siteSettingsTable).where(eq(siteSettingsTable.key, snapshotKey(appointmentId))).limit(1);
  if (!row) throw new Error("Signed contract wording is missing");
  return JSON.parse(row.value) as ServiceContractSnapshot;
}
