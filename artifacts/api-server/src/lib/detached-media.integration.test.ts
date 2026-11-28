import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { db, pool, sectionGuidesTable, chaletsTable, siteSettingsTable, ownerBookingsTable, bookingPaymentsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { LocalFile } from "./local-storage/files";
import { cleanupDetachedMedia, removeDetachedMedia, uploadedMediaPath } from "./detached-media";

let root: string;
const savedRoot = process.env.APP_STORAGE_DIR;
const guides: number[] = [], chalets: number[] = [];
const bookings: number[] = [];
const settingKey = `test-media-${randomUUID()}`;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "detached-media-"));
  process.env.APP_STORAGE_DIR = root;
});
after(async () => {
  if (guides.length) await db.delete(sectionGuidesTable).where(inArray(sectionGuidesTable.id, guides));
  if (chalets.length) await db.delete(chaletsTable).where(inArray(chaletsTable.id, chalets));
  if (bookings.length) await db.delete(ownerBookingsTable).where(inArray(ownerBookingsTable.id, bookings));
  await db.delete(siteSettingsTable).where(eq(siteSettingsTable.key, settingKey));
  await rm(root, { recursive: true, force: true });
  if (savedRoot === undefined) delete process.env.APP_STORAGE_DIR;
  else process.env.APP_STORAGE_DIR = savedRoot;
  await pool.end();
});
async function upload(contentType = "video/mp4") {
  const id = randomUUID();
  const file = new LocalFile(`private/uploads/${id}`);
  await file.save(Buffer.from("synthetic-test-bytes"), { contentType });
  return { file, url: `/api/storage/objects/uploads/${id}` };
}
async function guide(url: string) {
  const [row] = await db.insert(sectionGuidesTable).values({
    sectionKey: "test-media-cleanup", title: "اختبار حذف ملف اصطناعي", videoUrl: url,
  }).returning();
  guides.push(row.id);
  return row;
}

test("only upload media paths are eligible; contracts, receipts, arbitrary paths and external URLs are excluded", () => {
  const id = randomUUID();
  assert.equal(uploadedMediaPath(`/api/storage/objects/uploads/${id}.mp4`)?.path, `/objects/uploads/${id}.mp4`);
  for (const path of ["/etc/passwd", `/objects/photography-receipts/source/${id}`,
    `/objects/contracts/${id}`, `/objects/uploads/../${id}`,
    `https://example.invalid/api/storage/objects/uploads/${id}`]) assert.equal(uploadedMediaPath(path), null);
});
test("unchanged media, logo/gallery aliases and reordering never request deletion", async () => {
  const a = `/objects/uploads/${randomUUID()}`, b = `/objects/uploads/${randomUUID()}`;
  const removed: string[] = [];
  await removeDetachedMedia({ photos: [a, b], logoUrl: a }, { photos: [b], logoUrl: `/api/storage${a}` },
    async path => { removed.push(path); });
  assert.equal(removed.length, 0);
  await removeDetachedMedia({ photos: [a, a], videoUrl: b }, {}, async path => { removed.push(path); });
  assert.deepEqual(removed, [a, b]);
});
test("deleting a guide record frees its file and manifest", async () => {
  const media = await upload(), row = await guide(media.url);
  await db.delete(sectionGuidesTable).where(eq(sectionGuidesTable.id, row.id));
  await cleanupDetachedMedia(row);
  assert.equal((await media.file.exists())[0], false);
});
test("another guide keeps a shared video; removing its last reference frees it", async () => {
  const media = await upload(), a = await guide(media.url), b = await guide(media.url);
  await db.delete(sectionGuidesTable).where(eq(sectionGuidesTable.id, a.id));
  await cleanupDetachedMedia(a);
  assert.equal((await media.file.exists())[0], true);
  await db.delete(sectionGuidesTable).where(eq(sectionGuidesTable.id, b.id));
  await cleanupDetachedMedia(b);
  assert.equal((await media.file.exists())[0], false);
});
test("property photos and logos protect shared guide files across URL forms", async () => {
  const media = await upload("image/webp");
  const [row] = await db.insert(chaletsTable).values({
    nameAr: "اختبار حماية وسائط", descriptionAr: "ملف اصطناعي", location: "اختبار",
    pricePerNight: "0", whatsappNumber: "0500000000",
    photos: [media.url], logoUrl: media.url.replace("/api/storage", ""),
  }).returning();
  chalets.push(row.id);
  await cleanupDetachedMedia({ videoUrl: media.url });
  assert.equal((await media.file.exists())[0], true);
  await db.update(chaletsTable).set({ photos: [] }).where(eq(chaletsTable.id, row.id));
  await cleanupDetachedMedia({ photos: [media.url] });
  assert.equal((await media.file.exists())[0], true, "logo must remain independent of gallery");
  await db.delete(chaletsTable).where(eq(chaletsTable.id, row.id));
  await cleanupDetachedMedia({ logoUrl: media.url });
  assert.equal((await media.file.exists())[0], false);
});
test("JSON references outside the gallery protect files, including financial/contract attachment snapshots", async () => {
  const media = await upload("image/png");
  await db.insert(siteSettingsTable).values({
    key: settingKey, value: JSON.stringify({ contract: { financialProof: media.url } }),
  });
  await cleanupDetachedMedia({ photos: [media.url] });
  assert.equal((await media.file.exists())[0], true);
  await db.delete(siteSettingsTable).where(eq(siteSettingsTable.key, settingKey));
  await cleanupDetachedMedia({ photos: [media.url] });
  assert.equal((await media.file.exists())[0], false);
});
test("missing files never fail record cleanup and PDFs are never unlinked", async () => {
  await cleanupDetachedMedia({ videoUrl: `/objects/uploads/${randomUUID()}` });
  const pdf = await upload("application/pdf");
  await cleanupDetachedMedia({ videoUrl: pdf.url });
  assert.equal((await pdf.file.exists())[0], true);
});
test("a financial receipt or signed-contract attachment protects even a detached gallery image", async () => {
  const media = await upload("image/png");
  const ownerId = `test-media-${randomUUID()}`;
  const [booking] = await db.insert(ownerBookingsTable).values({
    ownerId, clientName: "اختبار حماية المرفقات", bookingDate: "2000-01-01",
    contractSigned: true, contractSignatureDataUrl: media.url,
  }).returning();
  bookings.push(booking.id);
  const [payment] = await db.insert(bookingPaymentsTable).values({
    ownerId, bookingId: booking.id, amount: "0", paymentDate: "2000-01-01", receiptUrl: media.url,
  }).returning();
  await cleanupDetachedMedia({ photos: [media.url] });
  assert.equal((await media.file.exists())[0], true);
  await db.delete(bookingPaymentsTable).where(eq(bookingPaymentsTable.id, payment.id));
  await cleanupDetachedMedia({ photos: [media.url] });
  assert.equal((await media.file.exists())[0], true, "the historical contract still references the file");
  await db.delete(ownerBookingsTable).where(eq(ownerBookingsTable.id, booking.id));
  await cleanupDetachedMedia({ photos: [media.url] });
  assert.equal((await media.file.exists())[0], false);
});
test("replacement keeps the new upload and deletes only the detached previous upload", async () => {
  const old = await upload(), next = await upload();
  await cleanupDetachedMedia({ videoUrl: old.url }, { videoUrl: next.url });
  assert.equal((await old.file.exists())[0], false);
  assert.equal((await next.file.exists())[0], true);
});
