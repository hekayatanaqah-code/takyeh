import { db } from "@workspace/db";
import { applicationDatabaseDialect } from "@workspace/db/runtime-dialect";
import { sql } from "drizzle-orm";
import { ObjectStorageService, ObjectNotFoundError } from "#object-storage";
import { logger } from "./logger";

type MediaRecord = {
  photos?: unknown; galleryPhotos?: unknown; logoUrl?: unknown;
  videoUrl?: unknown; imageUrl?: unknown;
};

// Deliberately no arbitrary paths, directories, financial documents or sweeper.
export function mediaValues(record: MediaRecord): string[] {
  return [record.photos, record.galleryPhotos, record.logoUrl, record.videoUrl, record.imageUrl]
    .flatMap(value => Array.isArray(value) ? value : [value])
    .flatMap(value => typeof value === "string" ? [value]
      : value && typeof value === "object" && "url" in value && typeof value.url === "string" ? [value.url] : []);
}

export function uploadedMediaPath(raw: string): { path: string; identity: string } | null {
  let path = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const allowed = ["https://takyeh.sa", process.env.PUBLIC_SITE_URL, process.env.PUBLIC_URL]
        .filter(Boolean).flatMap(origin => {
          try { return [new URL(origin!).origin]; } catch { return []; }
        });
      if (!allowed.includes(url.origin)) return null;
      path = url.pathname;
    } catch { return null; }
  }
  const match = path.match(/^(?:\/api\/storage)?\/objects\/uploads\/([a-f0-9-]{36})(?:\.[a-z0-9]{1,12})?$/i);
  return match ? { path: path.replace(/^\/api\/storage/, ""), identity: match[1]!.toLowerCase() } : null;
}

export async function removeDetachedMedia(
  before: MediaRecord, after: MediaRecord,
  removeIfUnreferenced: (path: string, identity: string) => Promise<void>,
): Promise<void> {
  const retained = new Set(mediaValues(after).map(value => uploadedMediaPath(value)?.path ?? value));
  const candidates = new Map(mediaValues(before).flatMap(value => {
    const object = uploadedMediaPath(value);
    return object && !retained.has(object.path) ? [[object.path, object] as const] : [];
  }));
  for (const object of candidates.values()) await removeIfUnreferenced(object.path, object.identity);
}

// Include ALL string/array/JSON columns, not just gallery URLs: contracts,
// receipts, logos, product cards, historical bookings and settings may share a
// file. Audit logs describe previous mutations, not live attachments.
const storage = new ObjectStorageService();

export async function cleanupDetachedMedia(before: MediaRecord, after: MediaRecord = {}): Promise<void> {
  await removeDetachedMedia(before, after, async (path, identity) => {
    try {
      // The current cloud runtime is PostgreSQL. Never risk a dialect fallback
      // that deletes bytes without successfully checking every reference.
      if (applicationDatabaseDialect !== "postgresql") throw new Error("Unsupported media reference dialect");
      await db.transaction(async tx => {
        // Inspect the actual schema, including legacy attachment tables, rather
        // than assuming every declaration has already been migrated.
        const catalog = await tx.execute(sql`
          select c.table_schema, c.table_name, c.column_name
          from information_schema.columns c
          join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name
          where c.table_schema=current_schema() and t.table_type='BASE TABLE'
            and c.data_type in ('text','character varying','character','ARRAY','json','jsonb','USER-DEFINED')
          order by c.table_name, c.ordinal_position`);
        const tables = new Map<string, { table: ReturnType<typeof sql>; columns: ReturnType<typeof sql>[] }>();
        for (const column of catalog.rows as { table_schema: string; table_name: string; column_name: string }[]) {
          if (/audit|session|notification_delivery/i.test(column.table_name)) continue;
          const entry = tables.get(column.table_name) ?? {
            table: sql`${sql.identifier(column.table_schema)}.${sql.identifier(column.table_name)}`, columns: [],
          };
          entry.columns.push(sql`${sql.identifier(column.column_name)}`);
          tables.set(column.table_name, entry);
        }
        const referenceTables = [...tables.values()];
        if (!referenceTables.length) throw new Error("Media reference catalog is empty");
        // Block concurrent attachment writes during the final check + unlink.
        // Deterministic order also serializes simultaneous media cleanups.
        await tx.execute(sql`set local lock_timeout = '5s'`);
        await tx.execute(sql`lock table ${sql.join(referenceTables.map(({ table }) => sql`${table}`), sql`, `)} in share row exclusive mode`);
        const checks = referenceTables.map(({ table, columns }) => sql`
          select 1 from ${table} where ${sql.join(columns.map(column =>
            sql`position(${identity} in lower(cast(${column} as text))) > 0`), sql` or `)} limit 1`);
        const result = await tx.execute(sql`select 1 from (${sql.join(checks.map(check => sql`(${check})`), sql` union all `)}) media_references limit 1`);
        if (result.rows.length) return;
        const file = await storage.getObjectEntityFile(path);
        const [metadata] = await file.getMetadata();
        if (!/^(image|video)\//i.test(metadata.contentType ?? "")) return;
        await file.delete({ ignoreNotFound: true });
      });
    } catch (error) {
      if (error instanceof ObjectNotFoundError || (error as { code?: number })?.code === 404) return;
      // Saving/removing a database record must not be undone by missing bytes,
      // permissions, disk failure or an incomplete reference inspection.
      logger.warn({ errorCode: (error as { code?: string; cause?: { code?: string } })?.cause?.code
        ?? (error as { code?: string })?.code ?? "MEDIA_CLEANUP_FAILED", objectPath: path },
      "Detached media retained: storage cleanup could not finish safely");
    }
  });
}
